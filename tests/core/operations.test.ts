import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  closeGap,
  createClipForMedia,
  createTextClip,
  deleteClips,
  duplicateClips,
  groupClips,
  moveClip,
  moveClips,
  moveTrack,
  pasteClips,
  removeTrack,
  setClipSpeed,
  setTransition,
  splitAt,
  splitClip,
  trimClipEnd,
  trimClipStart,
  upsertKeyframe,
  validateProject,
  type Project,
  type VideoClip
} from '@core/index'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number, trackId = videoTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId, start })) as VideoClip
}

function expectValid(p: Project) {
  expect(validateProject(p)).toEqual([])
}

describe('timeline operations', () => {
  it('adds clips and rejects overlaps / wrong track kinds', () => {
    const p = baseProject()
    addVideo(p, 0)
    expect(() => addVideo(p, S(5))).toThrow(/occupied/)
    expect(() => addClip(p, createClipForMedia(p.media.med_v, { trackId: audioTrack(p), start: S(20) }))).toThrow(/cannot hold/)
    addVideo(p, S(10))
    expectValid(p)
  })

  it('moves clips within and across tracks atomically', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    expect(() => moveClip(p, b.id, S(5))).toThrow(/occupied/)
    const top = addTrack(p, 'video')
    moveClip(p, b.id, S(3), top.id)
    expect(p.clips[b.id]).toMatchObject({ start: S(3), trackId: top.id })
    // group move by delta
    moveClips(p, [a.id, b.id], S(1))
    expect(p.clips[a.id].start).toBe(S(1))
    expect(p.clips[b.id].start).toBe(S(4))
    expect(() => moveClips(p, [a.id], -S(5))).toThrow(/before 0/)
    expectValid(p)
  })

  it('trims start/end within source bounds and neighbours', () => {
    const p = baseProject()
    const a = addVideo(p, S(2))
    trimClipStart(p, a.id, S(4))
    expect(p.clips[a.id]).toMatchObject({ start: S(4), duration: S(8), sourceIn: S(2) })
    // cannot extend before source 0
    trimClipStart(p, a.id, 0)
    expect(p.clips[a.id]).toMatchObject({ start: S(2), sourceIn: 0, duration: S(10) })
    // cannot extend past media end
    trimClipEnd(p, a.id, S(100))
    expect(p.clips[a.id].duration).toBe(S(10))
    const b = addVideo(p, S(13))
    trimClipEnd(p, a.id, S(6))
    trimClipEnd(p, a.id, S(20))
    expect(p.clips[a.id].duration).toBe(S(10)) // source limit (12s end < 13s neighbour)
    trimClipStart(p, b.id, 0)
    expect(p.clips[b.id].start).toBe(S(13)) // blocked by a (ends at 12) and source 0
    expectValid(p)
  })

  it('splits clips mapping source time and keyframes', () => {
    const p = baseProject()
    const a = addVideo(p, S(1))
    upsertKeyframe(p.clips[a.id].keyframes, 'visual.opacity', 0, 0)
    upsertKeyframe(p.clips[a.id].keyframes, 'visual.opacity', S(10), 1)
    const r = splitClip(p, a.id, S(5))!
    const [l, rt] = r.map((id) => p.clips[id] as VideoClip)
    expect(l).toMatchObject({ start: S(1), duration: S(4), sourceIn: 0 })
    expect(rt).toMatchObject({ start: S(5), duration: S(6), sourceIn: S(4) })
    expect(rt.keyframes['visual.opacity'][0].value).toBeCloseTo(0.4)
    expect(l.keyframes['visual.opacity'].at(-1)!.value).toBeCloseTo(0.4)
    expect(splitClip(p, a.id, S(1))).toBeNull()
    expectValid(p)
  })

  it('splits all clips under the playhead', () => {
    const p = baseProject()
    addVideo(p, 0)
    addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    expect(splitAt(p, S(3))).toHaveLength(2)
    expect(Object.keys(p.clips)).toHaveLength(4)
    expectValid(p)
  })

  it('deletes with and without ripple', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const c = addVideo(p, S(25))
    deleteClips(p, [b.id], { ripple: true })
    expect(p.clips[c.id].start).toBe(S(15))
    deleteClips(p, [a.id])
    expect(p.clips[c.id].start).toBe(S(15))
    closeGap(p, videoTrack(p), S(5))
    expect(p.clips[c.id].start).toBe(0)
    expectValid(p)
  })

  it('duplicates and pastes, creating tracks when needed and remapping groups', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const [dup] = duplicateClips(p, [a.id])
    expect(p.clips[dup]).toMatchObject({ start: S(10), trackId: a.trackId })
    groupClips(p, [a.id, dup])
    const pasted = pasteClips(p, [p.clips[a.id], p.clips[dup]], S(5))
    expect(pasted).toHaveLength(2)
    const g = p.clips[pasted[0]].groupId
    expect(g).toBeTruthy()
    expect(g).not.toBe(p.clips[a.id].groupId)
    expect(p.clips[pasted[1]].groupId).toBe(g)
    expect(p.clips[pasted[0]].trackId).not.toBe(a.trackId) // occupied -> new track
    expectValid(p)
  })

  it('changes speed adjusting duration', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    setClipSpeed(p, a.id, 2)
    expect(p.clips[a.id].duration).toBe(S(5))
    setClipSpeed(p, a.id, 0.5)
    expect(p.clips[a.id].duration).toBe(S(20))
    expectValid(p)
  })

  it('keeps transitions only between adjacent clips', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const tid = setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    expect(p.transitions[tid]).toBeTruthy()
    moveClip(p, b.id, S(11))
    expect(p.transitions[tid]).toBeUndefined()
    expect(() => setTransition(p, a.id, b.id, 'cross-dissolve', S(1))).toThrow()
  })

  it('reorders and removes tracks', () => {
    const p = baseProject()
    const t = addTrack(p, 'text')
    expect(p.tracks[0].id).toBe(t.id)
    addClip(p, createTextClip({ trackId: t.id, start: 0 }))
    moveTrack(p, t.id, 1)
    expect(p.tracks[1].id).toBe(t.id)
    removeTrack(p, t.id)
    expect(Object.keys(p.clips)).toHaveLength(0)
    expectValid(p)
  })

  it('respects locked tracks', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    p.tracks[0].locked = true
    expect(() => moveClip(p, a.id, S(1))).toThrow(/locked/)
    expect(() => deleteClips(p, [a.id])).toThrow(/locked/)
  })
})
