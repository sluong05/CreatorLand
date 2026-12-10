/** Stream 1G (video / canvas): reverse, speed to 100× + duration, and friends. */
import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveAudio, resolveFrame, setClipSpeed, sourceTimeAt, validateProject, type Project, type VideoClip } from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { MAX_CLIP_SPEED, setClipsReverse, speedForDuration } from '@core/speed/speedOps'
import { MAX_AUDIBLE_SPEED } from '@core/composition/resolve'
import { MAX_PLAY_RATE, videoRequests } from '@core/playback/videoSync'
import { averageHex, keySampleProject } from '@core/composition/keyPick'
import { applyCanvasBackgroundToAll, setClipCanvasBackground } from '@core/composition/canvasBackground'
import { ASPECT_MENU, MAX_CANVAS_SIDE, MIN_CANVAS_SIDE, applyAspect, originalCanvasSize, setCanvasSize } from '@core/composition/canvasSize'
import { S, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start })) as VideoClip
}

describe('reverse (VE-005)', () => {
  it('reverses a video clip and its separated audio together, and back', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    separateAudio(p, v.id)
    const audio = Object.values(p.clips).find((c) => c.type === 'audio')!
    expect(setClipsReverse(p, [v.id], true)).toBe(2)
    expect((p.clips[v.id] as VideoClip).reverse).toBe(true)
    expect((p.clips[audio.id] as VideoClip).reverse).toBe(true)
    // Reversed: the first timeline frame shows the end of the source.
    expect(sourceTimeAt(p.clips[v.id] as VideoClip, 0)).toBe(S(10))
    expect(sourceTimeAt(p.clips[v.id] as VideoClip, S(9))).toBe(S(1))
    expect(validateProject(p)).toEqual([])
    expect(setClipsReverse(p, [v.id], false)).toBe(2)
    expect((p.clips[audio.id] as VideoClip).reverse).toBe(false)
  })

  it('leaves separated audio alone once it no longer lines up with the video', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    separateAudio(p, v.id)
    const audio = Object.values(p.clips).find((c) => c.type === 'audio')!
    audio.start = S(1)
    setClipsReverse(p, [v.id], true)
    expect((p.clips[audio.id] as VideoClip).reverse).toBe(false)
  })

  it('refuses clips that cannot be reversed and locked tracks', () => {
    const p = baseProject()
    expect(() => setClipsReverse(p, [], true)).toThrow(/Select a video or audio/)
    const v = addVideo(p, 0)
    p.tracks.find((t) => t.id === v.trackId)!.locked = true
    expect(() => setClipsReverse(p, [v.id], true)).toThrow(/locked/)
  })
})

describe('speed to 100× and duration (VE-006, KF-014)', () => {
  it('typing a duration sets the matching speed', () => {
    const p = baseProject()
    const v = addVideo(p, 0) // 10 s
    expect(speedForDuration(v, S(2))).toBeCloseTo(5)
    setClipSpeed(p, v.id, speedForDuration(v, S(2)))
    expect(p.clips[v.id].duration).toBe(S(2))
    expect(speedForDuration({ duration: S(10), speed: 1 }, 0)).toBe(1)
    expect(speedForDuration({ duration: S(10), speed: 1 }, Number.NaN)).toBe(1)
    expect(speedForDuration({ duration: S(10), speed: 1 }, 1)).toBe(MAX_CLIP_SPEED)
  })

  it('accepts 50× and 100×: the clip gets that much shorter and still validates', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    setClipSpeed(p, v.id, 50)
    expect(p.clips[v.id].duration).toBe(S(0.2))
    setClipSpeed(p, v.id, 100)
    expect(p.clips[v.id].duration).toBe(S(0.1))
    expect(sourceTimeAt(p.clips[v.id] as VideoClip, S(0.05))).toBe(S(5))
    expect(validateProject(p)).toEqual([])
  })

  it('mutes clips faster than the audible limit and drives their decoder by seeks', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    setClipSpeed(p, v.id, MAX_AUDIBLE_SPEED)
    expect(resolveAudio(p).length).toBe(1)
    setClipSpeed(p, v.id, 20)
    expect(resolveAudio(p).length).toBe(0)
    const frame = resolveFrame(p, S(0.1))
    const req = videoRequests(p, frame, S(0.1))
    expect(req[0].speed).toBeGreaterThan(MAX_PLAY_RATE)
    expect(req[0].canPlay).toBe(false)
    setClipSpeed(p, v.id, 4)
    expect(videoRequests(p, resolveFrame(p, S(0.1)), S(0.1))[0].canPlay).toBe(true)
  })
})

describe('aspect presets and custom size (VE-020, VE-021, PM-016)', () => {
  it('new presets have the right ratio and even sides', () => {
    const p = baseProject()
    applyAspect(p, '2.35:1')
    expect(p.settings).toMatchObject({ width: 2538, height: 1080, aspectPreset: '2.35:1' })
    for (const a of ASPECT_MENU) {
      applyAspect(p, a)
      const [x, y] = a.split(':').map(Number)
      expect(p.settings.width % 2 + (p.settings.height % 2)).toBe(0)
      expect(Math.abs(p.settings.width / p.settings.height - x / y)).toBeLessThan(a === '21:9' ? 0.04 : 0.002) // 21:9 is the 2560×1080 ultrawide size
    }
  })

  it('Original uses the first main-track clip (rotation applied), even sides', () => {
    const p = baseProject()
    expect(() => applyAspect(p, 'original')).toThrow(/Add a video or photo/)
    p.media.med_v.width = 1080
    p.media.med_v.height = 1350
    addVideo(p, S(5))
    p.media.med_i.width = 801
    p.media.med_i.height = 601
    addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 }))
    applyAspect(p, 'original')
    expect(p.settings).toMatchObject({ width: 802, height: 602, aspectPreset: 'custom' })
    delete p.clips[Object.values(p.clips).find((c) => c.type === 'image')!.id]
    applyAspect(p, 'original')
    expect(p.settings).toMatchObject({ width: 1080, height: 1350, aspectPreset: '4:5' })
    p.media.med_v.rotation = 90
    expect(originalCanvasSize(p)).toEqual({ width: 1350, height: 1080 })
  })

  it('custom size is clamped and made even; layers keep normalized positions', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    v.visual.transform.x = 0.25
    setCanvasSize(p, 1201, 627.6)
    expect(p.settings).toMatchObject({ width: 1202, height: 628, aspectPreset: 'custom' })
    setCanvasSize(p, 3, 99999)
    expect(p.settings).toMatchObject({ width: MIN_CANVAS_SIDE, height: MAX_CANVAS_SIDE })
    expect(() => setCanvasSize(p, Number.NaN, 10)).toThrow()
    expect(() => setCanvasSize(p, -5, 10)).toThrow()
    setCanvasSize(p, 1080, 1920)
    expect(p.settings.aspectPreset).toBe('9:16')
    const box = resolveFrame(p, 0).layers[0].box
    expect(box.cx).toBeCloseTo(1080 * 0.25)
    expect(validateProject(p)).toEqual([])
  })
})

describe('per-clip canvas background (VE-022, VE-023)', () => {
  it('the bottom-most picture decides the background; falls back to the project', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    p.settings.background = { type: 'color', color: '#112233' }
    setClipCanvasBackground(p, [a.id], { type: 'color', color: '#FF0000' })
    setClipCanvasBackground(p, [b.id], { type: 'blur', amount: 0.6 })
    expect(resolveFrame(p, S(1)).background).toEqual({ type: 'color', color: '#ff0000' })
    expect(resolveFrame(p, S(11)).background).toEqual({ type: 'blur', amount: 0.6 })
    expect(resolveFrame(p, S(25)).background).toEqual({ type: 'color', color: '#112233' }) // nothing on screen
    setClipCanvasBackground(p, [a.id], { type: 'none' })
    expect(resolveFrame(p, S(1)).background).toEqual({ type: 'color', color: '#000000' })
    setClipCanvasBackground(p, [a.id], null)
    expect(p.clips[a.id]).not.toHaveProperty('visual.canvasBackground')
    expect(resolveFrame(p, S(1)).background).toEqual({ type: 'color', color: '#112233' })
    expect(validateProject(p)).toEqual([])
  })

  it('validates input and applies to all', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    expect(() => setClipCanvasBackground(p, [a.id], { type: 'color', color: 'red' })).toThrow(/colour/)
    expect(() => setClipCanvasBackground(p, [a.id], { type: 'blur', amount: Number.NaN })).toThrow()
    setClipCanvasBackground(p, [a.id], { type: 'blur', amount: 9 })
    expect((p.clips[a.id] as VideoClip).visual.canvasBackground).toEqual({ type: 'blur', amount: 1 })
    setClipCanvasBackground(p, [b.id], { type: 'color', color: '#00ff00' })
    applyCanvasBackgroundToAll(p, { type: 'blur', amount: 0.35 })
    expect(p.settings.background).toEqual({ type: 'blur', amount: 0.35 })
    expect((p.clips[a.id] as VideoClip).visual.canvasBackground).toBeUndefined()
    expect((p.clips[b.id] as VideoClip).visual.canvasBackground).toBeUndefined()
    expect(() => setClipCanvasBackground(p, ['nope'], null)).toThrow(/Select a video/)
  })
})

describe('chroma-key eyedropper (MK-006)', () => {
  it('samples the clip alone, before key/adjustments/effects, at the same place', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10))
    const v = (p.clips[a.id] as VideoClip).visual
    v.chromaKey.enabled = true
    v.adjustments.brightness = 0.5
    v.mask.shape = 'ellipse'
    v.opacity = 0.3
    v.transform.x = 0.3
    p.clips[a.id].keyframes = { 'visual.opacity': [{ id: 'k', time: 0, value: 0.1, easing: 'linear' }], 'visual.transform.y': [{ id: 'k2', time: 0, value: 0.6, easing: 'linear' }] }
    const q = keySampleProject(p, a.id)!
    expect(Object.keys(q.clips)).toEqual([a.id])
    const qv = (q.clips[a.id] as VideoClip).visual
    expect(qv.chromaKey.enabled).toBe(false)
    expect(qv.adjustments.brightness).toBe(0)
    expect(qv.mask.shape).toBe('none')
    expect(qv.opacity).toBe(1)
    expect(Object.keys(q.clips[a.id].keyframes)).toEqual(['visual.transform.y'])
    expect(resolveFrame(q, S(1)).layers[0].box).toEqual(resolveFrame(p, S(1)).layers[0].box)
    // The original project is untouched.
    expect((p.clips[a.id] as VideoClip).visual.chromaKey.enabled).toBe(true)
    expect(p.clips[b.id]).toBeTruthy()
    expect(keySampleProject(p, 'nope')).toBeNull()
  })

  it('averages a small square of pixels', () => {
    const w = 10
    const h = 10
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) data.set([0, 177, 64, 255], i * 4)
    data.set([255, 255, 255, 255], (5 * w + 5) * 4) // one outlier
    expect(averageHex(data, w, h, 2, 2, 2)).toBe('#00b140')
    const hex = averageHex(data, w, h, 5, 5, 2)!
    expect(parseInt(hex.slice(1, 3), 16)).toBe(10) // 255 / 25
    expect(averageHex(data, w, h, -1, 3)).toBeNull()
    expect(averageHex(data, w, h, 0, 0, 2)).toBe('#00b140') // clipped at the corner
  })
})
