import { describe, expect, it } from 'vitest'
import {
  ANIMATABLE_PROPERTIES,
  KEYFRAME_PRESETS,
  addClip,
  addKeyframes,
  adjacentKeyframeTime,
  applyKeyframePreset,
  clearKeyframes,
  createClipForMedia,
  createEditorStore,
  describeProperty,
  evaluateProperty,
  gainAt,
  getPath,
  keyframeColumns,
  keyframesAtTime,
  moveKeyframes,
  removeKeyframes,
  replaceKeyframeRange,
  resolveAudio,
  resolveFrame,
  setKeyframeEasing,
  toggleKeyframes,
  updateKeyframe,
  updateTrack,
  validateProject,
  type AudioClip,
  type ImageClip,
  type Project,
  type VideoClip
} from '@core/index'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function withImage(): { p: Project; img: ImageClip } {
  const p = baseProject()
  const img = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: S(1) })) as ImageClip
  return { p, img }
}

describe('keyframe operations', () => {
  it('adds keys holding the current value and inherits the split segment easing', () => {
    const { p, img } = withImage()
    img.visual.opacity = 0.8
    const [k] = addKeyframes(p, img.id, ['visual.opacity'], S(1))
    expect(k).toMatchObject({ time: S(1), value: 0.8, easing: 'linear' })
    addKeyframes(p, img.id, ['visual.opacity'], S(3), { values: { 'visual.opacity': 0 }, easing: 'ease-in' })
    // A key inserted inside an ease-in segment? No: segment from 1s uses 'linear'; set it to hold and insert.
    setKeyframeEasing(p, img.id, [{ path: 'visual.opacity', id: k.id }], 'hold')
    const [mid] = addKeyframes(p, img.id, ['visual.opacity'], S(2))
    expect(mid.easing).toBe('hold')
    expect(mid.value).toBeCloseTo(0.8) // hold keeps the first value until the next key
    expect(img.keyframes['visual.opacity'].map((x) => x.time)).toEqual([S(1), S(2), S(3)])
    // Re-adding at the same time updates instead of duplicating.
    addKeyframes(p, img.id, ['visual.opacity'], S(2) + 2000, { values: { 'visual.opacity': 0.5 } })
    expect(img.keyframes['visual.opacity']).toHaveLength(3)
    expect(validateProject(p)).toEqual([])
  })

  it('clamps key times to the clip and rejects unknown paths and locked tracks', () => {
    const { p, img } = withImage()
    const [k] = addKeyframes(p, img.id, ['visual.transform.x'], S(999))
    expect(k.time).toBe(img.duration)
    expect(() => addKeyframes(p, img.id, ['visual.nope'], 0)).toThrow(/cannot be animated/)
    updateTrack(p, img.trackId, { locked: true })
    expect(() => addKeyframes(p, img.id, ['visual.opacity'], 0)).toThrow(/locked/)
  })

  it('toggles a group of properties (position = x + y) on and off', () => {
    const { p, img } = withImage()
    const paths = ['visual.transform.x', 'visual.transform.y']
    expect(toggleKeyframes(p, img.id, paths, S(1))).toBe(true)
    expect(Object.keys(img.keyframes).sort()).toEqual(paths)
    // Partially keyed (only x at 2s) -> toggle adds the missing one rather than removing.
    addKeyframes(p, img.id, ['visual.transform.x'], S(2), { values: { 'visual.transform.x': 0.9 } })
    expect(toggleKeyframes(p, img.id, paths, S(2))).toBe(true)
    expect(img.keyframes['visual.transform.y']).toHaveLength(2)
    expect(toggleKeyframes(p, img.id, paths, S(2))).toBe(false)
    expect(img.keyframes['visual.transform.x']).toHaveLength(1)
  })

  it('removing the last key freezes the animated value into the static property', () => {
    const { p, img } = withImage()
    addKeyframes(p, img.id, ['visual.transform.rotation'], 0, { values: { 'visual.transform.rotation': 0 } })
    addKeyframes(p, img.id, ['visual.transform.rotation'], S(2), { values: { 'visual.transform.rotation': 90 } })
    const [a, b] = img.keyframes['visual.transform.rotation']
    removeKeyframes(p, img.id, [{ path: 'visual.transform.rotation', id: a.id }])
    expect(img.keyframes['visual.transform.rotation']).toHaveLength(1)
    removeKeyframes(p, img.id, [{ path: 'visual.transform.rotation', id: b.id }])
    expect(img.keyframes['visual.transform.rotation']).toBeUndefined()
    expect(img.visual.transform.rotation).toBe(90)
    // clearKeyframes keeps the value visible at the given time.
    addKeyframes(p, img.id, ['visual.opacity'], 0, { values: { 'visual.opacity': 0 } })
    addKeyframes(p, img.id, ['visual.opacity'], S(2), { values: { 'visual.opacity': 1 } })
    clearKeyframes(p, img.id, ['visual.opacity'], S(1))
    expect(img.visual.opacity).toBeCloseTo(0.5)
    expect(img.keyframes['visual.opacity']).toBeUndefined()
  })

  it('moves keys together, clamped to the clip, replacing keys they land on', () => {
    const { p, img } = withImage() // image clip duration 5s
    for (const [t, v] of [[0, 0], [S(1), 0.5], [S(2), 1]] as const) addKeyframes(p, img.id, ['visual.opacity'], t, { values: { 'visual.opacity': v } })
    addKeyframes(p, img.id, ['visual.transform.x'], S(1))
    const col = keyframesAtTime(img, S(1))
    expect(col).toHaveLength(2)
    moveKeyframes(p, img.id, col, S(0.5))
    expect(img.keyframes['visual.opacity'].map((k) => k.time)).toEqual([0, S(1.5), S(2)])
    expect(img.keyframes['visual.transform.x'][0].time).toBe(S(1.5))
    // Land on the 2s key: it is replaced, the moved key wins.
    moveKeyframes(p, img.id, [col[0]], S(0.5))
    expect(img.keyframes['visual.opacity'].map((k) => [k.time, k.value])).toEqual([[0, 0], [S(2), 0.5]])
    // Clamp at the clip end.
    moveKeyframes(p, img.id, [col[0]], S(100))
    expect(img.keyframes['visual.opacity'].at(-1)!.time).toBe(img.duration)
    updateKeyframe(p, img.id, col[0], { value: 0.25, time: S(3) })
    expect(img.keyframes['visual.opacity'].at(-1)).toMatchObject({ time: S(3), value: 0.25 })
    expect(validateProject(p)).toEqual([])
  })

  it('groups keys into timeline columns and finds prev/next key times', () => {
    const { p, img } = withImage()
    addKeyframes(p, img.id, ['visual.opacity', 'visual.transform.x'], S(1))
    addKeyframes(p, img.id, ['visual.opacity'], S(3))
    const cols = keyframeColumns(img.keyframes)
    expect(cols.map((c) => [c.time, c.refs.length])).toEqual([[S(1), 2], [S(3), 1]])
    const paths = ['visual.opacity']
    expect(adjacentKeyframeTime(img.keyframes, paths, S(2), 1)).toBe(S(3))
    expect(adjacentKeyframeTime(img.keyframes, paths, S(2), -1)).toBe(S(1))
    expect(adjacentKeyframeTime(img.keyframes, paths, S(3), 1)).toBeUndefined()
  })

  it('replaceKeyframeRange writes tracked samples and keeps keys outside the window', () => {
    const map = { 'visual.transform.x': [{ id: 'a', time: 0, value: 0.1, easing: 'linear' as const }, { id: 'b', time: S(1), value: 0.2, easing: 'linear' as const }, { id: 'c', time: S(4), value: 0.9, easing: 'hold' as const }] }
    replaceKeyframeRange(map, 'visual.transform.x', S(0.5), S(3), [{ time: S(1), value: 0.3 }, { time: S(2), value: 0.4 }, { time: S(9), value: 1 }])
    expect(map['visual.transform.x'].map((k) => [k.time, k.value])).toEqual([[0, 0.1], [S(1), 0.3], [S(2), 0.4], [S(4), 0.9]])
    replaceKeyframeRange(map, 'visual.transform.x', 0, S(10), [])
    expect(map['visual.transform.x']).toBeUndefined()
  })

  it('animates every catalogued property kind through the shared resolver', () => {
    const { p, img } = withImage()
    img.visual.mask.shape = 'ellipse'
    const visualPaths = ANIMATABLE_PROPERTIES.filter((d) => d.group !== 'Audio' && d.group !== 'Text').map((d) => d.path)
    for (const path of visualPaths) {
      expect(getPath(img, path), path).toBeTypeOf('number')
      addKeyframes(p, img.id, [path], 0, { values: { [path]: 0 } })
      addKeyframes(p, img.id, [path], S(2), { values: { [path]: 0.5 } })
    }
    const layer = resolveFrame(p, S(2)).layers[0] // clip starts at 1s -> local 1s, halfway
    expect(layer.opacity).toBeCloseTo(0.25)
    expect(layer.box.rotation).toBeCloseTo(0.25)
    expect(layer.crop.left).toBeCloseTo(0.25)
    expect(layer.mask.feather).toBeCloseTo(0.25)
    expect(layer.mask.centerX).toBeCloseTo(0.25)
    expect(layer.adjustments.brightness).toBeCloseTo(0.25)
    expect(layer.adjustments.blur).toBeCloseTo(0.25)
    expect(layer.adjustments.sharpen).toBeCloseTo(0.25)
    expect(layer.box.cx).toBeCloseTo(0.25 * 1920)
  })

  it('animates effect parameters by effect id', () => {
    const { p, img } = withImage()
    img.visual.effects.push({ id: 'fx1', type: 'pixelate', enabled: true, params: { size: 0 } })
    addKeyframes(p, img.id, ['visual.effects.fx1.size'], 0, { values: { 'visual.effects.fx1.size': 0 } })
    addKeyframes(p, img.id, ['visual.effects.fx1.size'], S(4), { values: { 'visual.effects.fx1.size': 40 } })
    expect(resolveFrame(p, S(2)).layers[0].effects[0].params.size).toBeCloseTo(10)
    expect(describeProperty('visual.effects.fx1.size', img).label).toBe('Pixelate size')
  })

  it('volume keyframes shape the audio gain used by preview and export', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    addKeyframes(p, a.id, ['audio.volume'], 0, { values: { 'audio.volume': 1 }, easing: 'hold' })
    addKeyframes(p, a.id, ['audio.volume'], S(2), { values: { 'audio.volume': 0.2 } })
    const seg = resolveAudio(p)[0]
    expect(gainAt(seg, S(1.9))).toBeCloseTo(1) // hold until the next key
    expect(gainAt(seg, S(2.5))).toBeCloseTo(0.2)
  })

  it('is undoable as one step through the store', () => {
    const { p, img } = withImage()
    const store = createEditorStore(p)
    store.getState().apply('Add keyframe', (d) => void toggleKeyframes(d, img.id, ['visual.opacity'], 0))
    expect(store.getState().project.clips[img.id].keyframes['visual.opacity']).toHaveLength(1)
    store.getState().undo()
    expect(store.getState().project.clips[img.id].keyframes['visual.opacity']).toBeUndefined()
  })
})

describe('keyframe animation presets', () => {
  it('fade in / out write opacity keys over the chosen duration', () => {
    const { p, img } = withImage()
    applyKeyframePreset(p, img.id, 'fade-in', { duration: S(1) })
    applyKeyframePreset(p, img.id, 'fade-out', { duration: S(1) })
    const at = (t: number) => evaluateProperty(img, 'visual.opacity', t)!
    expect(at(0)).toBe(0)
    expect(at(S(1))).toBe(1)
    expect(at(S(2.5))).toBe(1)
    expect(at(img.duration)).toBe(0)
    expect(at(S(0.5))).toBeGreaterThan(0.5) // ease-out rises fast
    expect(img.keyframes['visual.opacity']).toHaveLength(4)
  })

  it('zoom and Ken Burns scale relative to the layer size and keep the aspect', () => {
    const { p, img } = withImage()
    img.visual.transform.scaleX = img.visual.transform.scaleY = 0.5 // picture-in-picture
    applyKeyframePreset(p, img.id, 'ken-burns-in')
    const sx = (t: number) => evaluateProperty(img, 'visual.transform.scaleX', t)!
    expect(sx(0)).toBeCloseTo(0.525)
    expect(sx(img.duration)).toBeCloseTo(0.65)
    expect(evaluateProperty(img, 'visual.transform.scaleY', S(2))).toBeCloseTo(sx(S(2)))
    // Re-applying another whole-clip preset replaces the scale keys instead of stacking.
    applyKeyframePreset(p, img.id, 'zoom-out')
    expect(img.keyframes['visual.transform.scaleX']).toHaveLength(2)
    expect(sx(0)).toBeCloseTo(0.525 * 1.3)
  })

  it('slide in starts off-canvas and ends at the current position', () => {
    const { p, img } = withImage()
    img.visual.transform.x = 0.2
    applyKeyframePreset(p, img.id, 'slide-in-left', { duration: S(0.5) })
    const box = (t: number) => resolveFrame(p, t).layers[0].box
    expect(box(S(1)).cx).toBeCloseTo(-0.8 * 1920)
    expect(box(S(1.5)).cx).toBeCloseTo(0.2 * 1920)
  })

  it('every preset applies to photos and videos and keeps the project valid', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    for (const def of KEYFRAME_PRESETS) {
      expect(() => applyKeyframePreset(p, v.id, def.id)).not.toThrow()
      expect(validateProject(p)).toEqual([])
    }
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    expect(() => applyKeyframePreset(p, a.id, 'fade-in')).toThrow()
  })
})
