import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  createClipForMedia,
  DEFAULT_FREEZE_DURATION,
  freezeTarget,
  insertFreezeFrame,
  resolveAudio,
  resolveFrame,
  setClipSpeed,
  setFreezeDuration,
  setTransition,
  sourceTimeAt,
  upsertKeyframe,
  validateProject,
  type Project,
  type VideoClip
} from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { S, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number, trackId = videoTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId, start })) as VideoClip
}
const vids = (p: Project, trackId: string) =>
  Object.values(p.clips).filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start) as VideoClip[]

describe('freeze frame', () => {
  it('splits at the playhead, inserts a 3 s hold of that exact frame and ripples the track', () => {
    const p = baseProject()
    const tr = videoTrack(p)
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const { freezeId, start } = insertFreezeFrame(p, a.id, S(4))
    expect(start).toBe(S(4))
    const [left, hold, right, next] = vids(p, tr)
    expect(left.id).toBe(a.id)
    expect(left.duration).toBe(S(4))
    expect(hold.id).toBe(freezeId)
    expect(hold).toMatchObject({ freezeFrame: true, start: S(4), duration: DEFAULT_FREEZE_DURATION, sourceIn: S(4) })
    expect(right).toMatchObject({ start: S(7), sourceIn: S(4), duration: S(6) })
    expect(next.id).toBe(b.id)
    expect(next.start).toBe(S(13))
    // Every moment of the hold shows the frozen frame.
    expect(sourceTimeAt(hold, S(4))).toBe(S(4))
    expect(sourceTimeAt(hold, S(6.9))).toBe(S(4))
    expect(validateProject(p)).toEqual([])
  })

  it('freezes the frame actually on screen for sped-up clips', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    setClipSpeed(p, a.id, 2) // 10 s source -> 5 s on the timeline
    const { freezeId } = insertFreezeFrame(p, a.id, S(2))
    expect(p.clips[freezeId]).toMatchObject({ sourceIn: S(4), speed: 1 })
    expect(validateProject(p)).toEqual([])
  })

  it('renders the held frame in the resolved composition (preview and export share it)', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const { freezeId } = insertFreezeFrame(p, a.id, S(4), S(2))
    const f = resolveFrame(p, S(5))
    const layer = f.layers.find((l) => 'clipId' in l && l.clipId === freezeId) as { sourceTime?: number } | undefined
    expect(layer?.sourceTime).toBe(S(4))
    // And no audio plays from the hold.
    expect(resolveAudio(p).some((x) => x.clipId === freezeId)).toBe(false)
  })

  it('bakes keyframed values at the frozen moment', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    upsertKeyframe(a.keyframes, 'visual.transform.x', 0, 0)
    upsertKeyframe(a.keyframes, 'visual.transform.x', S(10), 1)
    const { freezeId } = insertFreezeFrame(p, a.id, S(5))
    const hold = p.clips[freezeId] as VideoClip
    expect(hold.keyframes).toEqual({})
    expect(hold.visual.transform.x).toBeCloseTo(0.5, 5)
  })

  it('inserts before the clip at its first frame and keeps an incoming transition', () => {
    const p = baseProject()
    const tr = videoTrack(p)
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(0.5))
    const { freezeId } = insertFreezeFrame(p, b.id, S(10), S(1))
    const [, hold, moved] = vids(p, tr)
    expect(hold.id).toBe(freezeId)
    expect(hold).toMatchObject({ start: S(10), sourceIn: 0 })
    expect(moved).toMatchObject({ id: b.id, start: S(11) })
    const t = Object.values(p.transitions)[0]
    expect(t).toMatchObject({ fromClipId: a.id, toClipId: freezeId })
    expect(validateProject(p)).toEqual([])
  })

  it('splits and ripples separated audio so sound stays in sync', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const audioId = separateAudio(p, a.id)
    insertFreezeFrame(p, a.id, S(4), S(2))
    const audio = Object.values(p.clips).filter((c) => c.type === 'audio').sort((x, y) => x.start - y.start)
    expect(audio.map((c) => [c.start, c.duration])).toEqual([[0, S(4)], [S(6), S(6)]])
    expect(audio[0].id).toBe(audioId)
    expect(validateProject(p)).toEqual([])
  })

  it('picks the selected clip first, then the top-most video under the playhead', () => {
    const p = baseProject()
    const low = addVideo(p, 0)
    const top = addTrack(p, 'video')
    const high = addVideo(p, 0, top.id)
    expect(freezeTarget(p, S(3))?.id).toBe(high.id)
    expect(freezeTarget(p, S(3), [low.id])?.id).toBe(low.id)
    expect(freezeTarget(p, S(30))).toBeNull()
  })

  it('changing the hold length ripples later clips', () => {
    const p = baseProject()
    const tr = videoTrack(p)
    const a = addVideo(p, 0)
    const { freezeId } = insertFreezeFrame(p, a.id, S(4))
    setFreezeDuration(p, freezeId, S(5))
    expect(vids(p, tr).map((c) => c.start)).toEqual([0, S(4), S(9)])
    setFreezeDuration(p, freezeId, S(1))
    expect(vids(p, tr).map((c) => c.start)).toEqual([0, S(4), S(5)])
    expect(() => setFreezeDuration(p, a.id, S(1))).toThrow(/freeze/)
    expect(validateProject(p)).toEqual([])
  })
})
