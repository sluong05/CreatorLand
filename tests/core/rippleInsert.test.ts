import { describe, expect, it } from 'vitest'
import {
  addClip,
  addMarker,
  addTrack,
  createClipForMedia,
  createTextClip,
  insertPointFor,
  mainTrack,
  rippleInsertClips,
  setTransition,
  updateTrack,
  validateProject,
  type Project
} from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number, trackId = videoTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId, start }))
}
function addAudio(p: Project, start: number, trackId = audioTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_a, { trackId, start }))
}
const starts = (p: Project, trackId: string) =>
  Object.values(p.clips)
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start)
    .map((c) => c.start)

describe('ripple insert', () => {
  it('drops an overlay clip at the front of Main and pushes every track right by its length', () => {
    // Steven's case: footage on Main from 0, text + sounds over it, a clip on Video 3 to put first.
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const text = addTrack(p, 'text')
    const t1 = addClip(p, createTextClip({ trackId: text.id, start: S(2) }))
    const sfx = addAudio(p, S(1))
    const v3 = addTrack(p, 'video', 0, 'Video 3')
    const insert = addVideo(p, S(3), v3.id)
    insert.duration = S(4)
    addMarker(p, S(5))

    const r = rippleInsertClips(p, [insert.id], main, 0)
    expect(r).toEqual({ at: 0, length: S(4) })
    expect(p.clips[insert.id]).toMatchObject({ trackId: main, start: 0 })
    expect(p.clips[a.id].start).toBe(S(4))
    expect(p.clips[b.id].start).toBe(S(14))
    expect(p.clips[t1.id].start).toBe(S(6))
    expect(p.clips[sfx.id].start).toBe(S(5))
    expect(p.markers[0].time).toBe(S(9))
    expect(starts(p, v3.id)).toEqual([])
    expect(validateProject(p)).toEqual([])
  })

  it('inside a clip, drag-and-drop inserts at its nearer edge', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const v2 = addTrack(p, 'video', 0)
    const c = addVideo(p, S(30), v2.id)
    expect(insertPointFor(p, main, S(3))).toBe(0)
    expect(insertPointFor(p, main, S(7))).toBe(S(10))
    const r = rippleInsertClips(p, [c.id], main, S(12))
    expect(r.at).toBe(S(10))
    expect(p.clips[a.id].start).toBe(0)
    expect(p.clips[c.id].start).toBe(S(10))
    expect(p.clips[b.id].start).toBe(S(20))
    expect(validateProject(p)).toEqual([])
  })

  it('insert at playhead splits the clip under it (and its separated audio) and inserts between the halves', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    const audioId = separateAudio(p, a.id)
    const v2 = addTrack(p, 'video', 0)
    const c = addVideo(p, S(20), v2.id)
    c.duration = S(2)
    rippleInsertClips(p, [c.id], main, S(4), { inside: 'split' })
    expect(starts(p, main)).toEqual([0, S(4), S(6)])
    const right = Object.values(p.clips).find((x) => x.trackId === main && x.start === S(6))!
    expect(right.duration).toBe(S(6))
    const audio = Object.values(p.clips).filter((x) => x.type === 'audio').sort((x, y) => x.start - y.start)
    expect(audio.map((x) => [x.start, x.duration])).toEqual([[0, S(4)], [S(6), S(6)]])
    expect(audio[0].id).toBe(audioId)
    expect(audio[1].type === 'audio' && audio[1].linkedClipId).toBe(right.id)
    expect(validateProject(p)).toEqual([])
  })

  it('leaves clips that play across the insert point (background music) and locked tracks alone', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const music = addAudio(p, 0) // 30 s, spans the cut at 10 s
    const locked = addTrack(p, 'text')
    const t = addClip(p, createTextClip({ trackId: locked.id, start: S(12) }))
    updateTrack(p, locked.id, { locked: true })
    const v2 = addTrack(p, 'video', 0)
    const c = addVideo(p, S(40), v2.id)
    rippleInsertClips(p, [c.id], main, S(10))
    expect(p.clips[music.id].start).toBe(0)
    expect(p.clips[t.id].start).toBe(S(12))
    expect(p.clips[a.id].start).toBe(0)
    expect(p.clips[b.id].start).toBe(S(20))
    expect(validateProject(p)).toEqual([])
  })

  it('moves a clip’s separated audio along with it', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    const v2 = addTrack(p, 'video', 0)
    const c = addVideo(p, S(30), v2.id)
    const ca = separateAudio(p, c.id)
    rippleInsertClips(p, [c.id], main, 0)
    expect(p.clips[c.id].start).toBe(0)
    expect(p.clips[ca].start).toBe(0)
    expect(p.clips[a.id].start).toBe(S(10))
    expect(validateProject(p)).toEqual([])
  })

  it('keeps the spacing of several clips and drops transitions that no longer touch', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const v2 = addTrack(p, 'video', 0)
    const x = addVideo(p, S(30), v2.id)
    const y = addVideo(p, S(42), v2.id)
    y.duration = S(3)
    const r = rippleInsertClips(p, [x.id, y.id], main, S(10))
    expect(r.length).toBe(S(15))
    expect(starts(p, main)).toEqual([0, S(10), S(22), S(25)])
    expect(Object.keys(p.transitions)).toHaveLength(0)
    expect(validateProject(p)).toEqual([])
  })

  it('refuses clips the track cannot hold and locked targets', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const s = addAudio(p, 0)
    expect(() => rippleInsertClips(p, [s.id], main, 0)).toThrow(/cannot hold/)
    const v2 = addTrack(p, 'video', 0)
    const c = addVideo(p, 0, v2.id)
    updateTrack(p, main, { locked: true })
    expect(() => rippleInsertClips(p, [c.id], main, 0)).toThrow(/locked/)
  })

  it('main track is the bottom video track', () => {
    const p = baseProject()
    const main = videoTrack(p)
    addTrack(p, 'video', 0)
    addTrack(p, 'text', 0)
    expect(mainTrack(p)?.id).toBe(main)
  })
})
