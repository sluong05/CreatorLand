import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, createTextClip, mainTrack, validateProject, type Project } from '@core/index'
import { separateAudio } from '@core/audio/operations'
import {
  bladeAt,
  clearTrackRange,
  clipsBeside,
  dropMediaOnTrack,
  linkAction,
  linkAudio,
  mediaDropCollides,
  moveToNewTrackAbove,
  nudgeClips,
  overwriteClips,
  spotTaken,
  splitAllAt,
  unlinkAudio
} from '@core/timeline/editTools'
import { cropClipsToAspect, mirrorClips, normalizeAngle, rotateClips } from '@core/composition/quickActions'
import { cropDrag, cropForAspect, lockCropAspect } from '@core/composition/canvasEdit'
import { copyKeyframes, pasteKeyframes } from '@core/timeline/keyframeClipboard'
import { addKeyframes } from '@core/timeline/keyframeOps'
import type { VideoClip } from '@core/model/types'
import { S, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number, trackId = videoTrack(p), duration = S(4)) {
  const c = addClip(p, createClipForMedia(p.media.med_v, { trackId, start }))
  c.duration = duration
  return c
}
const onTrack = (p: Project, trackId: string) =>
  Object.values(p.clips)
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.start, c.duration])

describe('select left / right of the playhead', () => {
  it('selects clips starting at/after (right) or ending at/before (left) the time, skipping locked tracks', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(4))
    const t = addTrack(p, 'text')
    const txt = addClip(p, createTextClip({ trackId: t.id, start: S(2) }, {}, S(5)))
    expect(clipsBeside(p, S(4), 'right')).toEqual([b.id])
    expect(clipsBeside(p, S(4), 'left')).toEqual([a.id])
    expect(clipsBeside(p, S(2), 'right')).toEqual([txt.id, b.id])
    p.tracks.find((x) => x.id === t.id)!.locked = true
    expect(clipsBeside(p, S(2), 'right')).toEqual([b.id])
  })
})

describe('nudge', () => {
  it('moves by exact frames and refuses at a neighbour or the start', () => {
    const p = baseProject()
    const a = addVideo(p, S(1))
    addVideo(p, S(6))
    expect(nudgeClips(p, [a.id], 1, 30)).toBe(Math.round(1e6 / 30))
    expect(p.clips[a.id].start).toBe(S(1) + Math.round(1e6 / 30))
    nudgeClips(p, [a.id], -1, 30)
    expect(p.clips[a.id].start).toBe(S(1))
    nudgeClips(p, [a.id], -10, 30)
    expect(p.clips[a.id].start).toBe(S(1) - Math.round(1e7 / 30))
    expect(() => nudgeClips(p, [a.id], -100, 30)).toThrow(/start/)
    // Back to 1-5 s; 31 more frames would run into the clip at 6 s.
    nudgeClips(p, [a.id], 10, 30)
    expect(() => nudgeClips(p, [a.id], 31, 30)).toThrow(/next clip/)
    expect(() => nudgeClips(p, [], 1, 30)).toThrow()
  })
})

describe('split all / blade', () => {
  it('splits every unlocked track at the time, whatever is selected', () => {
    const p = baseProject()
    addVideo(p, 0)
    const t = addTrack(p, 'text')
    addClip(p, createTextClip({ trackId: t.id, start: 0 }, {}, S(4)))
    const locked = addTrack(p, 'text')
    addClip(p, createTextClip({ trackId: locked.id, start: 0 }, {}, S(4)))
    locked.locked = true
    expect(splitAllAt(p, S(2))).toHaveLength(2)
    expect(Object.keys(p.clips)).toHaveLength(5)
    expect(validateProject(p)).toEqual([])
  })
  it('blade cuts one clip at a time, or all tracks', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const t = addTrack(p, 'text')
    addClip(p, createTextClip({ trackId: t.id, start: 0 }, {}, S(4)))
    expect(bladeAt(p, a.id, S(2))).toHaveLength(1)
    expect(p.clips[a.id].duration).toBe(S(2))
    expect(Object.keys(p.clips)).toHaveLength(3)
    expect(bladeAt(p, a.id, S(1), true)).toHaveLength(2)
    expect(bladeAt(p, a.id, 0)).toEqual([]) // on the edge: nothing
  })
})

describe('link / unlink separated audio', () => {
  it('unlinks and re-links a video and its separated audio', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const audioId = separateAudio(p, v.id)
    expect(linkAction(p, [v.id])).toEqual({ kind: 'unlink', audio: [audioId] })
    expect(unlinkAudio(p, [v.id, audioId])).toBe(1)
    expect(p.clips[audioId]).toMatchObject({ linkedClipId: null })
    expect(linkAction(p, [v.id])).toBeNull()
    expect(linkAction(p, [v.id, audioId])).toEqual({ kind: 'link', video: v.id, audio: [audioId] })
    linkAudio(p, [v.id, audioId])
    expect(p.clips[audioId]).toMatchObject({ linkedClipId: v.id })
  })
  it('refuses to link unrelated audio', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    unlinkAudio(p, [separateAudio(p, v.id)])
    const music = addClip(p, createClipForMedia(p.media.med_a, { trackId: p.tracks.find((t) => t.kind === 'audio')!.id, start: S(20) }))
    expect(linkAction(p, [v.id, music.id])).toBeNull()
    expect(() => linkAudio(p, [v.id, music.id])).toThrow()
  })
})

describe('overwrite and new-track drops', () => {
  it('clearTrackRange cuts and removes only what is inside the range', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    addVideo(p, 0)
    addVideo(p, S(4))
    clearTrackRange(p, vt, S(3), S(5))
    expect(onTrack(p, vt)).toEqual([
      [0, S(3)],
      [S(5), S(3)]
    ])
  })
  it('overwriteClips replaces what is under the moved clip; nothing shifts', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    addVideo(p, 0)
    const b = addVideo(p, S(4))
    const t = addTrack(p, 'video')
    const ov = addVideo(p, 0, t.id, S(2))
    const r = overwriteClips(p, [ov.id], vt, S(3))
    expect(r).toEqual({ at: S(3), length: S(2) })
    expect(onTrack(p, vt)).toEqual([
      [0, S(3)],
      [S(3), S(2)],
      [S(5), S(3)]
    ])
    expect(p.clips[b.id].start).toBe(S(5)) // the clip cut on its left keeps its id
    expect(validateProject(p)).toEqual([])
  })
  it('moveToNewTrackAbove puts clips on a fresh track above the target', () => {
    const p = baseProject()
    const t1 = addTrack(p, 'text', 0)
    const t2 = addTrack(p, 'text', 0)
    addClip(p, createTextClip({ trackId: t1.id, start: 0 }, {}, S(4)))
    const sticker = addClip(p, createTextClip({ trackId: t2.id, start: S(10) }, {}, S(2)))
    expect(spotTaken(p, [sticker.id], t1.id, -S(9))).toBe(true)
    const id = moveToNewTrackAbove(p, [sticker.id], t1.id, -S(9))
    const idx = p.tracks.findIndex((t) => t.id === id)
    expect(p.tracks[idx + 1].id).toBe(t1.id)
    expect(p.clips[sticker.id]).toMatchObject({ trackId: id, start: S(1) })
    expect(onTrack(p, t1.id)).toEqual([[0, S(4)]])
  })
  it('dropMediaOnTrack inserts (pushing the rest right) or overwrites on the main track', () => {
    const mk = () => {
      const p = baseProject()
      const main = mainTrack(p)!.id
      addVideo(p, 0)
      addVideo(p, S(4))
      return { p, main }
    }
    const a = mk()
    expect(mediaDropCollides(a.p, a.p.media.med_v, a.main, S(3.9))).toBe(true)
    const tracks = a.p.tracks.length
    const r = dropMediaOnTrack(a.p, a.p.media.med_v, a.main, S(3.9), 'insert')
    expect(r.at).toBe(S(4))
    expect(a.p.tracks).toHaveLength(tracks) // the temporary track is gone
    expect(onTrack(a.p, a.main)).toEqual([
      [0, S(4)],
      [S(4), S(10)],
      [S(14), S(4)]
    ])
    const b = mk()
    dropMediaOnTrack(b.p, b.p.media.med_v, b.main, S(2), 'overwrite')
    expect(onTrack(b.p, b.main)).toEqual([
      [0, S(2)],
      [S(2), S(10)]
    ])
    expect(validateProject(b.p)).toEqual([])
  })
})

describe('quick actions', () => {
  it('mirror toggles flipH on all targets in one go', () => {
    const p = baseProject()
    const a = addVideo(p, 0) as VideoClip
    const b = addVideo(p, S(4)) as VideoClip
    expect(mirrorClips(p, [a.id, b.id])).toBe(true)
    expect([a.visual.transform.flipH, b.visual.transform.flipH]).toEqual([true, true])
    expect(mirrorClips(p, [a.id, b.id])).toBe(false)
    expect(a.visual.transform.flipH).toBe(false)
  })
  it('rotate 90 steps and normalises; animated rotation shifts every key', () => {
    const p = baseProject()
    const a = addVideo(p, 0) as VideoClip
    rotateClips(p, [a.id], 90)
    rotateClips(p, [a.id], 90)
    rotateClips(p, [a.id], 90)
    expect(a.visual.transform.rotation).toBe(-90)
    expect(normalizeAngle(540)).toBe(180)
    addKeyframes(p, a.id, ['visual.transform.rotation'], 0, { values: { 'visual.transform.rotation': 10 } })
    addKeyframes(p, a.id, ['visual.transform.rotation'], S(1), { values: { 'visual.transform.rotation': 350 } })
    rotateClips(p, [a.id], 90)
    expect(a.keyframes['visual.transform.rotation'].map((k) => k.value)).toEqual([100, 440])
  })
  it('crop presets: 1:1 on 1920×1080 cuts 21.875% each side; Original removes the crop', () => {
    const p = baseProject()
    const a = addVideo(p, 0) as VideoClip
    cropClipsToAspect(p, [a.id], 1)
    expect(a.visual.crop.left).toBeCloseTo(0.21875, 6)
    expect(a.visual.crop.right).toBeCloseTo(0.21875, 6)
    expect(a.visual.crop.top).toBe(0)
    cropClipsToAspect(p, [a.id], 9 / 16)
    expect(1920 * (1 - a.visual.crop.left - a.visual.crop.right)).toBeCloseTo((1080 * 9) / 16, 3)
    cropClipsToAspect(p, [a.id], null)
    expect(a.visual.crop).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(cropForAspect(1000, 1000, 2)).toEqual({ left: 0, right: 0, top: 0.25, bottom: 0.25 })
    expect(() => cropClipsToAspect(p, [a.id], -1)).toThrow()
  })
  it('a locked ratio survives crop drags (corner and edge)', () => {
    const crop = cropForAspect(1920, 1080, 1)
    const box = { cx: 960, cy: 540, width: 1080, height: 1080, rotation: 0, flipH: false, flipV: false }
    const base = { box, crop, srcW: 1920, srcH: 1080, fit: 'fit' as const, canvasW: 1920, canvasH: 1080, scaleX: 1, scaleY: 1, aspect: 1 }
    const ratio = (c: typeof crop) => (1920 * (1 - c.left - c.right)) / (1080 * (1 - c.top - c.bottom))
    const corner = cropDrag({ ...base, handle: { hx: 1, hy: 1 }, pointer: { x: 960 + 540 - 200, y: 540 + 540 - 50 } })
    expect(ratio(corner.crop)).toBeCloseTo(1, 6)
    const edge = cropDrag({ ...base, handle: { hx: -1, hy: 0 }, pointer: { x: 960 - 540 + 300, y: 540 } })
    expect(ratio(edge.crop)).toBeCloseTo(1, 6)
    const free = cropDrag({ ...base, aspect: null, handle: { hx: -1, hy: 0 }, pointer: { x: 960 - 540 + 300, y: 540 } })
    expect(ratio(free.crop)).not.toBeCloseTo(1, 2)
    // Never beyond the source.
    const big = lockCropAspect({ left: 0, right: 0, top: 0, bottom: 0 }, 1920, 1080, 1, 'right', 'bottom')
    expect(Math.min(big.left, big.right, big.top, big.bottom)).toBeGreaterThanOrEqual(0)
    expect((1920 * (1 - big.left - big.right)) / (1080 * (1 - big.top - big.bottom))).toBeCloseTo(1, 6)
  })
})

describe('keyframe copy / paste', () => {
  it('pastes the same relative animation on another clip at a time', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(4))
    const keys = [
      ...addKeyframes(p, a.id, ['visual.transform.scaleX'], S(1), { values: { 'visual.transform.scaleX': 1 } }),
      ...addKeyframes(p, a.id, ['visual.transform.scaleX'], S(2), { values: { 'visual.transform.scaleX': 2 }, easing: 'ease-in' })
    ]
    const copied = copyKeyframes(p.clips[a.id], keys.map((k) => ({ path: 'visual.transform.scaleX', id: k.id })))
    expect(copied.map((k) => [k.rel, k.value])).toEqual([
      [0, 1],
      [S(1), 2]
    ])
    const r = pasteKeyframes(p, b.id, copied, S(1))
    expect(r).toEqual({ pasted: 2, skipped: 0 })
    expect(p.clips[b.id].keyframes['visual.transform.scaleX'].map((k) => [k.time, k.value, k.easing])).toEqual([
      [S(1), 1, 'linear'],
      [S(2), 2, 'ease-in']
    ])
    // Past the end: skipped; nothing fits: error.
    expect(pasteKeyframes(p, b.id, copied, S(3.5))).toEqual({ pasted: 1, skipped: 1 })
    expect(() => pasteKeyframes(p, b.id, copied, S(9))).toThrow()
    const txt = addClip(p, createTextClip({ trackId: addTrack(p, 'text').id, start: 0 }, {}, S(4)))
    expect(() => pasteKeyframes(p, txt.id, [{ path: 'audio.volume', rel: 0, value: 1, easing: 'linear' }], 0)).toThrow(/fit/)
  })
})
