import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, createTextClip, mainTrack, validateProject, type Project, type VideoClip } from '@core/index'
import { setClipDuration, retimeToDuration, canRetimeByDrag, formatSpeed } from '@core/timeline/retime'
import { moveLayer, moveLayers, moveToMainTrack, moveToOverlay, canMoveToMain } from '@core/timeline/layerOrder'
import { resetAllProperties, resettableGroups } from '@core/timeline/resetAll'
import { S, baseProject, videoTrack } from './fixtures'

const addVideo = (p: Project, start: number, trackId = videoTrack(p)) => addClip(p, createClipForMedia(p.media.med_v, { trackId, start })) as VideoClip
const addImage = (p: Project, start: number, trackId = videoTrack(p)) => addClip(p, createClipForMedia(p.media.med_i, { trackId, start }))
const ti = (p: Project, id: string) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId)

describe('VE-041 clip duration', () => {
  it('sets a photo to exactly 2.5 s, and ripples later clips in ripple mode', () => {
    const p = baseProject()
    const a = addImage(p, 0)
    const b = addImage(p, a.duration)
    expect(setClipDuration(p, a.id, S(2.5), { ripple: true })).toBe(S(2.5))
    expect(p.clips[a.id].duration).toBe(S(2.5))
    expect(p.clips[b.id].start).toBe(S(2.5))
    validateProject(p)
  })
  it('without ripple the length stops at the next clip', () => {
    const p = baseProject()
    const a = addImage(p, 0)
    addImage(p, S(5))
    expect(setClipDuration(p, a.id, S(9))).toBe(S(5))
  })
  it('rejects zero / NaN', () => {
    const p = baseProject()
    const a = addImage(p, 0)
    expect(() => setClipDuration(p, a.id, 0)).toThrow()
    expect(() => setClipDuration(p, a.id, Number.NaN)).toThrow()
  })
})

describe('VE-044 speed by drag', () => {
  it('dragging the right edge from 10 s to 5 s makes it 2×, same source span', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    expect(v.duration).toBe(S(10))
    const base = { duration: v.duration, speed: v.speed, end: v.start + v.duration }
    expect(retimeToDuration(p, v.id, base, S(5))).toBe(2)
    expect(p.clips[v.id]).toMatchObject({ start: 0, duration: S(5), speed: 2 })
    // A second step of the same gesture recomputes from the base.
    expect(retimeToDuration(p, v.id, base, S(20))).toBe(0.5)
    expect(p.clips[v.id].duration).toBe(S(20))
  })
  it('the left edge keeps the end fixed and cannot cross the previous clip', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    a.duration = S(2)
    const v = addVideo(p, S(4))
    const base = { duration: v.duration, speed: 1, end: S(14) }
    retimeToDuration(p, v.id, base, S(5), { fromStart: true })
    expect(p.clips[v.id]).toMatchObject({ start: S(9), duration: S(5), speed: 2 })
    retimeToDuration(p, v.id, base, S(30), { fromStart: true })
    expect(p.clips[v.id].start).toBe(S(2))
    expect(p.clips[v.id].duration).toBe(S(12))
    validateProject(p)
  })
  it('grows into the next clip only with ripple (which pushes it)', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    const n = addVideo(p, S(10))
    const base = { duration: v.duration, speed: 1, end: S(10) }
    retimeToDuration(p, v.id, base, S(20))
    expect(p.clips[v.id].duration).toBe(S(10))
    retimeToDuration(p, v.id, base, S(20), { ripple: true })
    expect(p.clips[v.id].duration).toBe(S(20))
    expect(p.clips[n.id].start).toBe(S(20))
  })
  it('clamps to the speed range and refuses photos / curves / freeze frames', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    retimeToDuration(p, v.id, { duration: S(10), speed: 1, end: S(10) }, 1)
    expect((p.clips[v.id] as VideoClip).speed).toBeCloseTo(100)
    const img = addImage(p, S(20))
    expect(canRetimeByDrag(p, img.id)).toBe(false)
    expect(() => retimeToDuration(p, img.id, { duration: S(3), speed: 1, end: S(23) }, S(1))).toThrow()
    expect(formatSpeed(4 / 3)).toBe('1.33×')
    expect(formatSpeed(2)).toBe('2×')
  })
})

describe('VE-042 layer order', () => {
  function stack() {
    const p = baseProject()
    const main = videoTrack(p)
    const base = addVideo(p, 0, main)
    const over = addTrack(p, 'video', 0, 'Overlay')
    const ov = addImage(p, S(1), over.id)
    const titles = addTrack(p, 'text', 0, 'Titles')
    const title = addClip(p, createTextClip({ trackId: titles.id, start: S(1) }))
    return { p, main, base, ov, title, over, titles }
  }
  it('bring to front moves a clip above the title over it', () => {
    const { p, ov, title } = stack()
    expect(ti(p, ov.id)).toBeGreaterThan(ti(p, title.id))
    moveLayer(p, ov.id, 'front')
    expect(ti(p, ov.id)).toBeLessThan(ti(p, title.id))
    expect(p.clips[ov.id].start).toBe(S(1))
    validateProject(p)
  })
  it('send backward / to back stay above the main track', () => {
    const { p, ov, title, base } = stack()
    moveLayer(p, title.id, 'back')
    expect(ti(p, title.id)).toBeGreaterThan(ti(p, ov.id))
    expect(ti(p, title.id)).toBeLessThan(ti(p, base.id))
    expect(() => moveLayer(p, title.id, 'back')).toThrow(/main track/)
    expect(() => moveLayer(p, base.id, 'backward')).toThrow(/bottom layer/)
  })
  it('forward passes exactly one overlapping layer and reuses a free track', () => {
    const { p, ov, title, titles } = stack()
    const top = addTrack(p, 'video', 0, 'Top')
    const sticker = addImage(p, S(1), top.id)
    // title (index 1) is between sticker (0) and ov.
    moveLayer(p, ov.id, 'forward')
    expect(ti(p, ov.id)).toBeLessThan(ti(p, title.id))
    expect(ti(p, ov.id)).toBeGreaterThan(ti(p, sticker.id))
    expect(p.tracks.some((t) => t.id === titles.id)).toBe(true)
    expect(() => moveLayer(p, sticker.id, 'forward')).toThrow(/front/)
  })
  it('moveLayers reports when nothing can move', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    expect(() => moveLayers(p, [v.id], 'front')).toThrow()
  })
})

describe('VE-026 main track <-> overlay', () => {
  it('Move to main track inserts at its start and pushes later clips', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0, main)
    const b = addVideo(p, S(10), main)
    const over = addTrack(p, 'video', 0)
    const ov = addImage(p, S(10), over.id)
    expect(canMoveToMain(p, ov.id)).toBe(true)
    const r = moveToMainTrack(p, ov.id)
    expect(r.at).toBe(S(10))
    expect(p.clips[ov.id]).toMatchObject({ trackId: main, start: S(10) })
    expect(p.clips[b.id].start).toBe(S(10) + p.clips[ov.id].duration)
    expect(p.clips[a.id].start).toBe(0)
    expect(canMoveToMain(p, ov.id)).toBe(false)
  })
  it('Move to overlay lifts a main clip onto a free track above main (new track if needed)', () => {
    const p = baseProject()
    const main = mainTrack(p)!.id
    const a = addVideo(p, 0, main)
    const n = p.tracks.length
    moveToOverlay(p, a.id)
    expect(p.clips[a.id].trackId).not.toBe(main)
    expect(p.tracks.length).toBe(n + 1)
    expect(ti(p, a.id)).toBe(p.tracks.findIndex((t) => t.id === main) - 1)
    expect(p.clips[a.id].start).toBe(0)
    expect(() => moveToOverlay(p, a.id)).toThrow()
  })
})

describe('VE-018 reset all', () => {
  it('resets every changed group in one go, keeps speed and timing', () => {
    const p = baseProject()
    const v = addVideo(p, S(1))
    v.visual.opacity = 0.4
    v.visual.cornerRadius = 0.2
    v.visual.transform.x = 0.1
    v.audio.volume = 0.5
    v.speed = 2
    v.duration = S(5)
    expect(resettableGroups(v).sort()).toEqual(['audio', 'blend', 'style', 'transform'])
    expect(resetAllProperties(p, [v.id])).toBe(4)
    expect(p.clips[v.id]).toMatchObject({ start: S(1), duration: S(5), speed: 2 })
    const c = p.clips[v.id]
    if (c.type !== 'video') throw new Error()
    expect(c.visual.opacity).toBe(1)
    expect(c.visual.cornerRadius).toBe(0)
    expect(c.visual.transform.x).toBe(0.5)
    expect(c.audio.volume).toBe(1)
    expect(() => resetAllProperties(p, [v.id])).toThrow(/already/)
  })
})

import { nudgeVolumeDb } from '@core/audio/volumeNudge'
import { addClipMarker, clipMarkerTimes, clearClipMarkers } from '@core/timeline/clipMarkers'
import { markerTimes } from '@core/timeline/navigation'
import { collectSnapPoints } from '@core/timeline/snapping'
import { moveClips, splitClip, trimClipStart, duplicateClips, migrateProject } from '@core/index'

describe('KB-024 volume keys', () => {
  it('ten +0.1 dB steps make +1 dB; silence rises from -60 dB; keyframed volume gets a key', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    for (let i = 0; i < 10; i++) nudgeVolumeDb(p, [v.id], 0.1, 0)
    expect(20 * Math.log10((p.clips[v.id] as VideoClip).audio.volume)).toBeCloseTo(1, 6)
    ;(p.clips[v.id] as VideoClip).audio.volume = 0
    nudgeVolumeDb(p, [v.id], 1, 0)
    expect((p.clips[v.id] as VideoClip).audio.volume).toBeCloseTo(0.001 * Math.pow(10, 1 / 20))
    const img = addImage(p, S(20))
    expect(nudgeVolumeDb(p, [img.id], 1, 0)).toBeNull()
    const c = p.clips[v.id] as VideoClip
    c.keyframes['audio.volume'] = [
      { id: 'k1', time: 0, value: 1, easing: 'linear' },
      { id: 'k2', time: S(4), value: 1, easing: 'linear' }
    ]
    nudgeVolumeDb(p, [v.id], -6, S(2))
    expect(c.keyframes['audio.volume'].length).toBe(3)
    expect(c.keyframes['audio.volume'][1].value).toBeCloseTo(Math.pow(10, -6 / 20))
  })
})

describe('TL-034 clip markers', () => {
  it('stay on the clip frame when it moves, split and trim; feed navigation, snapping, migration', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    addClipMarker(p, v.id, S(3), 'look')
    addClipMarker(p, v.id, S(7))
    expect(markerTimes(p)).toEqual([S(3), S(7)])
    moveClips(p, [v.id], S(5))
    expect(clipMarkerTimes(p).sort((a, b) => a - b)).toEqual([S(8), S(12)])
    expect(collectSnapPoints(p)).toContain(S(8))
    expect(collectSnapPoints(p, { exclude: new Set([v.id]) })).not.toContain(S(8))
    const [l, r] = splitClip(p, v.id, S(10))!
    expect(p.clips[l].markers!.map((m) => m.time)).toEqual([S(3)])
    expect(p.clips[r].markers!.map((m) => m.time)).toEqual([S(2)])
    trimClipStart(p, r, S(11))
    expect(p.clips[r].markers!.map((m) => m.time)).toEqual([S(1)])
    expect(markerTimes(p)).toEqual([S(8), S(12)])
    const [dup] = duplicateClips(p, [l])
    expect(p.clips[dup].markers!.length).toBe(1)
    expect(() => addClipMarker(p, l, S(30))).toThrow()
    expect(clearClipMarkers(p, [l])).toBe(1)
    expect(p.clips[l].markers).toBeUndefined()
    validateProject(p)
    const raw = JSON.parse(JSON.stringify(p))
    raw.clips[r].markers = [{ id: 'x', time: 5 }, { bad: true }, null]
    raw.clips[dup].markers = 'nope'
    const m = migrateProject(raw)
    expect(m.clips[r].markers).toEqual([{ id: 'x', time: 5, label: '', color: '#f5a524' }])
    expect(m.clips[dup].markers).toBeUndefined()
  })
})

describe('KB-034 canvas guides', () => {
  it('adds, moves, removes and clamps guides; snap targets are in canvas px', async () => {
    const { addGuide, moveGuide, removeGuide, guideSnapTargets, sanitizeGuides, MAX_GUIDES } = await import('@core/composition/guides')
    const p = baseProject()
    const g = addGuide(p, 'x', 0.25)
    const h = addGuide(p, 'y', 1.4)
    expect(h.pos).toBe(1)
    moveGuide(p, g.id, -3)
    expect(p.settings.guides![0].pos).toBe(0)
    moveGuide(p, g.id, 0.5)
    const t = guideSnapTargets(p.settings)
    expect(t.xs).toEqual([0.5 * p.settings.width])
    expect(t.ys).toEqual([p.settings.height])
    removeGuide(p, g.id)
    removeGuide(p, h.id)
    expect(p.settings.guides).toBeUndefined()
    for (let i = 0; i < MAX_GUIDES; i++) addGuide(p, 'x', i / MAX_GUIDES)
    expect(() => addGuide(p, 'x', 0.5)).toThrow()
    expect(sanitizeGuides([{ id: 'a', axis: 'x', pos: 2 }, { id: 'b', axis: 'z', pos: 0 }, null, { id: 'c', axis: 'y', pos: NaN }])).toEqual([{ id: 'a', axis: 'x', pos: 1 }])
    expect(sanitizeGuides('nope')).toBeUndefined()
    expect(validateProject(p)).toEqual([])
  })
})
