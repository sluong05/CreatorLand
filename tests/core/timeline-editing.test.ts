import { describe, expect, it } from 'vitest'
import {
  addClip,
  addMarker,
  addTrack,
  clipsInBox,
  collectSnapPoints,
  createClipForMedia,
  createTextClip,
  editPoints,
  nextPoint,
  prevPoint,
  snapEdges,
  trimClipEnd,
  trimClipStart,
  updateTrack,
  validateProject,
  visibleRange,
  resolveAudio,
  type Project,
  type VideoClip
} from '@core/index'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number, trackId = videoTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId, start })) as VideoClip
}
const valid = (p: Project) => expect(validateProject(p)).toEqual([])

describe('normal trims stop at neighbours', () => {
  it('trimming the end into the next clip clamps; start into previous clamps', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    trimClipEnd(p, a.id, S(5))
    trimClipEnd(p, a.id, S(15))
    expect(a.duration).toBe(S(10))
    trimClipStart(p, b.id, S(12))
    trimClipStart(p, b.id, S(3))
    expect(b.start).toBe(S(10)) // can't go into a, and in-point 0 was restored at 10
    valid(p)
  })
})

describe('ripple trim', () => {
  it('shortening the end pulls later clips left, extending pushes them right', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const c = addVideo(p, S(25))
    trimClipEnd(p, a.id, S(6), { ripple: true })
    expect(a.duration).toBe(S(6))
    expect(b.start).toBe(S(6))
    expect(c.start).toBe(S(21))
    valid(p)
    trimClipEnd(p, a.id, S(8), { ripple: true })
    expect(b.start).toBe(S(8))
    expect(c.start).toBe(S(23))
    // capped by source length (10s): extending to 30 only adds 2s
    trimClipEnd(p, a.id, S(30), { ripple: true })
    expect(a.duration).toBe(S(10))
    expect(b.start).toBe(S(10))
    valid(p)
  })

  it('ripple trim of the start keeps the clip anchored and moves the in-point', () => {
    const p = baseProject()
    const a = addVideo(p, S(2))
    const b = addVideo(p, S(12))
    trimClipStart(p, a.id, S(5), { ripple: true }) // drag left edge 3s right
    expect(a.start).toBe(S(2))
    expect(a.sourceIn).toBe(S(3))
    expect(a.duration).toBe(S(7))
    expect(b.start).toBe(S(9))
    valid(p)
    // extend back past the source start: clamped to in-point 0
    trimClipStart(p, a.id, S(-10), { ripple: true })
    expect(a.sourceIn).toBe(0)
    expect(a.duration).toBe(S(10))
    expect(b.start).toBe(S(12))
    valid(p)
  })

  it('only ripples the trimmed clip track and respects speed', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0)
    a.speed = 2
    a.duration = S(5)
    const other = addTrack(p, 'video')
    const o = addVideo(p, S(8), other.id)
    const b = addVideo(p, S(8), main)
    trimClipStart(p, a.id, S(1), { ripple: true })
    expect(a.sourceIn).toBe(S(2))
    expect(b.start).toBe(S(7))
    expect(o.start).toBe(S(8))
    valid(p)
  })

  it('refuses on locked tracks', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    updateTrack(p, videoTrack(p), { locked: true })
    expect(() => trimClipEnd(p, a.id, S(4), { ripple: true })).toThrow(/locked/)
  })
})

describe('snapping', () => {
  it('collects clip edges, markers and the playhead, excluding dragged clips', () => {
    const p = baseProject()
    const a = addVideo(p, S(1))
    addVideo(p, S(20))
    addMarker(p, S(15))
    expect(collectSnapPoints(p, { playhead: S(3) })).toEqual([0, S(1), S(3), S(11), S(15), S(20), S(30)])
    expect(collectSnapPoints(p, { exclude: new Set([a.id]), includeMarkers: false })).toEqual([0, S(20), S(30)])
  })

  it('snaps the nearest edge within threshold, else nothing', () => {
    const pts = [0, S(10), S(20)]
    expect(snapEdges([S(9.9), S(14.9)], pts, S(0.2))).toEqual({ delta: S(0.1), point: S(10) })
    expect(snapEdges([S(5), S(15.05)], pts, S(0.2))).toEqual({ delta: 0, point: null })
    // end edge closer than start edge wins
    expect(snapEdges([S(9.8), S(19.95)], pts, S(0.3))).toEqual({ delta: S(0.05), point: S(20) })
  })
})

describe('navigation and marquee', () => {
  it('edit points and prev/next lookup', () => {
    const p = baseProject()
    addVideo(p, S(2))
    addClip(p, createTextClip({ trackId: addTrack(p, 'text').id, start: S(5) }, {}, S(3)))
    const pts = editPoints(p)
    expect(pts).toEqual([0, S(2), S(5), S(8), S(12)])
    expect(nextPoint(pts, S(2))).toBe(S(5))
    expect(prevPoint(pts, S(2))).toBe(0)
    expect(nextPoint(pts, S(12))).toBeNull()
    expect(prevPoint(pts, 0)).toBeNull()
  })

  it('marquee hits clips that intersect the box on the given tracks, skipping locked tracks', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const m = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(3) }))
    expect(clipsInBox(p, S(12), S(9), [videoTrack(p)])).toEqual([a.id, b.id])
    expect(clipsInBox(p, S(11), S(15), [videoTrack(p), audioTrack(p)])).toEqual([m.id, b.id])
    updateTrack(p, audioTrack(p), { locked: true })
    expect(clipsInBox(p, S(11), S(15), [videoTrack(p), audioTrack(p)])).toEqual([b.id])
  })

  it('visibleRange finds the window of a sorted track with a binary search', () => {
    const clips = Array.from({ length: 1000 }, (_, i) => ({ start: S(i * 4), duration: S(3) }))
    expect(visibleRange(clips, S(10), S(20))).toEqual([2, 5])
    expect(visibleRange(clips, S(3.5), S(3.9))).toEqual([1, 0]) // in a gap: empty
    expect(visibleRange(clips, S(-5), S(-1))).toEqual([0, -1])
    expect(visibleRange(clips, S(5000), S(6000))).toEqual([1000, 999])
  })
})

describe('solo', () => {
  it('soloing one track silences the others', () => {
    const p = baseProject()
    addVideo(p, 0)
    addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    expect(resolveAudio(p).length).toBe(2)
    updateTrack(p, audioTrack(p), { solo: true })
    const segs = resolveAudio(p)
    expect(segs.length).toBe(1)
    expect(segs[0].trackId).toBe(audioTrack(p))
  })
})
