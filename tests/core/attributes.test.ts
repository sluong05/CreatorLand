import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  createClipForMedia,
  createEditorStore,
  createShapeClip,
  createTextClip,
  createAdjustmentClip,
  resolveFrame,
  upsertKeyframe,
  validateProject,
  type AudioClip,
  type Project,
  type TextClip,
  type VideoClip
} from '@core/index'
import { addEffect } from '@core/effects/operations'
import { addBlurRegion } from '@core/timeline/blurRegion'
import {
  ATTRIBUTE_GROUPS,
  MIXED,
  applyGroupToAll,
  applyGroupToClip,
  applyToAllTargets,
  clipAttributeGroups,
  commonValue,
  compatibleGroups,
  extractAttributes,
  extractGroup,
  keyframePathInGroup,
  attributeGroup,
  pasteAttributes,
  sharedGroups
} from '@core/timeline/attributes'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function vid(p: Project, start: number, trackId = videoTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId, start })) as VideoClip
}
function img(p: Project, start: number, trackId = videoTrack(p)) {
  return addClip(p, createClipForMedia(p.media.med_i, { trackId, start }))
}
function aud(p: Project, start: number) {
  return addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start })) as AudioClip
}
/** Video clip with filter X, scale 120%, a brightness ramp and an effect with a keyframed param. */
function styledSource(p: Project): VideoClip {
  const a = vid(p, 0)
  a.visual.filter = { presetId: 'film-warm', intensity: 0.6 }
  a.visual.transform.scaleX = 1.2
  a.visual.transform.scaleY = 1.2
  a.visual.adjustments.contrast = 0.3
  a.visual.adjustments.brightness = 0.1
  upsertKeyframe(a.keyframes, 'visual.adjustments.brightness', 0, 0, 'linear')
  upsertKeyframe(a.keyframes, 'visual.adjustments.brightness', S(8), 0.5, 'linear')
  upsertKeyframe(a.keyframes, 'visual.transform.x', S(1), 0.3, 'linear')
  return a
}

describe('attribute group definitions', () => {
  it('every group has a label, clip types and fields; ids are unique', () => {
    const ids = ATTRIBUTE_GROUPS.map((g) => g.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const g of ATTRIBUTE_GROUPS) {
      expect(g.label).toBeTruthy()
      expect(g.clipTypes.length).toBeGreaterThan(0)
      expect(g.fields.length).toBeGreaterThan(0)
    }
    expect(() => attributeGroup('nope' as never)).toThrow()
  })

  it('lists the groups each clip kind carries', () => {
    const p = baseProject()
    const t = addTrack(p, 'text', 0)
    const v = vid(p, 0)
    expect(clipAttributeGroups(v)).toEqual(['transform', 'blend', 'style', 'adjust', 'filter', 'effects', 'animation', 'mask', 'chromaKey', 'speed', 'audio'])
    expect(clipAttributeGroups(img(p, S(20)))).not.toContain('speed')
    expect(clipAttributeGroups(img(p, S(30)))).not.toContain('audio')
    expect(clipAttributeGroups(aud(p, 0))).toEqual(['speed', 'audio'])
    const text = addClip(p, createTextClip({ trackId: t.id, start: 0 }))
    expect(clipAttributeGroups(text)).toEqual(['transform', 'blend', 'filter', 'effects', 'animation', 'textStyle'])
    const shape = addClip(p, createShapeClip({ trackId: t.id, start: S(10) }))
    expect(clipAttributeGroups(shape)).toContain('mask')
    expect(clipAttributeGroups(shape)).not.toContain('textStyle')
    const adj = addClip(p, createAdjustmentClip({ trackId: t.id, start: S(20) }))
    expect(clipAttributeGroups(adj)).toEqual(['blend', 'adjust', 'filter', 'effects', 'mask'])
    const freeze = vid(p, S(40))
    freeze.freezeFrame = true
    expect(clipAttributeGroups(freeze)).not.toContain('speed')
  })

  it('blur regions only carry blend and mask', () => {
    const p = baseProject()
    vid(p, 0)
    const id = addBlurRegion(p, { start: 0, duration: S(2) })
    expect(clipAttributeGroups(p.clips[id])).toEqual(['blend', 'mask'])
  })

  it('matches keyframe paths by prefix', () => {
    const adjust = attributeGroup('adjust')
    expect(keyframePathInGroup(adjust, 'visual.adjustments.brightness')).toBe(true)
    expect(keyframePathInGroup(adjust, 'visual.color.hsl.red.hue')).toBe(true)
    expect(keyframePathInGroup(adjust, 'visual.adjustmentsX')).toBe(false)
    expect(keyframePathInGroup(attributeGroup('audio'), 'audio.volume')).toBe(true)
    expect(keyframePathInGroup(attributeGroup('transform'), 'visual.opacity')).toBe(false)
  })
})

describe('extract', () => {
  it('deep-copies values and only the group keyframes', () => {
    const p = baseProject()
    const a = styledSource(p)
    const d = extractGroup(a, 'adjust')!
    expect((d.values['visual.adjustments'] as { contrast: number }).contrast).toBe(0.3)
    expect(Object.keys(d.keyframes)).toEqual(['visual.adjustments.brightness'])
    a.visual.adjustments.contrast = 0
    expect((d.values['visual.adjustments'] as { contrast: number }).contrast).toBe(0.3)
    expect(extractGroup(a, 'textStyle')).toBeNull()
  })

  it('records optional fields the source lacks', () => {
    const p = baseProject()
    const a = vid(p, 0)
    delete a.visual.color
    expect(extractGroup(a, 'adjust')!.absent).toEqual(['visual.color'])
  })

  it('text style excludes the words and content', () => {
    const p = baseProject()
    const t = addTrack(p, 'text', 0)
    const c = addClip(p, createTextClip({ trackId: t.id, start: 0 }, { content: 'Hello there', color: '#ff0000' })) as TextClip
    c.text.words = [{ text: 'Hello', start: 0, end: 100 }, { text: 'there', start: 100, end: 200 }]
    const d = extractGroup(c, 'textStyle')!
    const text = d.values.text as Record<string, unknown>
    expect(text.color).toBe('#ff0000')
    expect(text.content).toBeUndefined()
    expect(text.words).toBeUndefined()
  })

  it('snapshot holds all carried groups and survives JSON', () => {
    const p = baseProject()
    const a = styledSource(p)
    const snap = extractAttributes(a)
    expect(Object.keys(snap.groups)).toEqual(clipAttributeGroups(a))
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap)
    expect(snap.sourceDuration).toBe(a.duration)
  })
})

describe('paste attributes', () => {
  it('filter X and 120% scale onto 3 clips in one undo step; unticked groups stay', () => {
    const p = baseProject()
    const a = styledSource(p)
    const ids = [vid(p, S(10)).id, vid(p, S(20)).id, img(p, S(30)).id]
    const store = createEditorStore(p)
    const snap = extractAttributes(store.getState().project.clips[a.id])
    const r = store.getState().apply('Paste attributes', (d) => pasteAttributes(d, ids, snap, ['filter', 'transform']))
    expect(r.ok).toBe(true)
    for (const id of ids) {
      const c = store.getState().project.clips[id] as VideoClip
      expect(c.visual.filter).toEqual({ presetId: 'film-warm', intensity: 0.6 })
      expect(c.visual.transform.scaleX).toBe(1.2)
      expect(c.visual.adjustments.contrast).toBe(0) // Adjust unticked
      expect(c.keyframes['visual.transform.x']).toHaveLength(1)
      expect(c.keyframes['visual.adjustments.brightness']).toBeUndefined()
    }
    expect(store.getState().history.past).toHaveLength(1)
    store.getState().undo()
    for (const id of ids) expect((store.getState().project.clips[id] as VideoClip).visual.filter).toBeNull()
    expect(validateProject(store.getState().project)).toEqual([])
  })

  it('unticking Filter leaves filters unchanged', () => {
    const p = baseProject()
    const a = styledSource(p)
    const b = vid(p, S(10))
    b.visual.filter = { presetId: 'mono', intensity: 1 }
    pasteAttributes(p, [b.id], extractAttributes(a), ['transform', 'adjust'])
    expect(b.visual.filter).toEqual({ presetId: 'mono', intensity: 1 })
    expect(b.visual.adjustments.contrast).toBe(0.3)
  })

  it('replaces the target keyframes of the group and gives copies new ids', () => {
    const p = baseProject()
    const a = styledSource(p)
    const b = vid(p, S(10))
    upsertKeyframe(b.keyframes, 'visual.adjustments.saturation', S(1), 0.9, 'linear')
    upsertKeyframe(b.keyframes, 'visual.opacity', S(1), 0.5, 'linear')
    pasteAttributes(p, [b.id], extractAttributes(a), ['adjust'])
    expect(b.keyframes['visual.adjustments.saturation']).toBeUndefined()
    expect(b.keyframes['visual.opacity']).toHaveLength(1) // other group untouched
    expect(b.keyframes['visual.adjustments.brightness'].map((k) => [k.time, k.value])).toEqual([[0, 0], [S(8), 0.5]])
    expect(b.keyframes['visual.adjustments.brightness'][0].id).not.toBe(a.keyframes['visual.adjustments.brightness'][0].id)
  })

  it('clamps keyframes past a shorter target to its end, keeping the value there', () => {
    const p = baseProject()
    const a = styledSource(p) // brightness 0 → 0.5 over 0..8 s
    const b = vid(p, S(20))
    b.duration = S(4)
    pasteAttributes(p, [b.id], extractAttributes(a), ['adjust'])
    const keys = b.keyframes['visual.adjustments.brightness']
    expect(keys.map((k) => k.time)).toEqual([0, S(4)])
    expect(keys[1].value).toBeCloseTo(0.25, 6)
    expect(keys.every((k) => k.time <= b.duration)).toBe(true)
  })

  it('renders the pasted look the same as the source at the same clip-local time', () => {
    const p = baseProject()
    const a = styledSource(p)
    const b = vid(p, S(10))
    pasteAttributes(p, [b.id], extractAttributes(a), ['adjust', 'filter', 'transform'])
    const la = resolveFrame(p, S(3)).layers.find((l) => l.clipId === a.id)!
    const lb = resolveFrame(p, S(13)).layers.find((l) => l.clipId === b.id)!
    expect(lb.adjustments).toEqual(la.adjustments)
    expect(lb.filter).toEqual(la.filter)
  })

  it('effects get fresh ids and their keyframes follow', () => {
    const p = baseProject()
    const a = vid(p, 0)
    const fx = addEffect(p, a.id, 'pixelate')
    const param = Object.keys(a.visual.effects[0].params)[0]
    upsertKeyframe(a.keyframes, `visual.effects.${fx}.${param}`, S(1), 5, 'linear')
    a.visual.motionBlur = { enabled: true, shutter: 0.5 }
    const b = vid(p, S(10))
    const c = vid(p, S(20))
    pasteAttributes(p, [b.id, c.id], extractAttributes(a), ['effects'])
    for (const t of [b, c]) {
      expect(t.visual.effects).toHaveLength(1)
      expect(t.visual.effects[0].type).toBe('pixelate')
      expect(t.visual.effects[0].id).not.toBe(fx)
      expect(t.keyframes[`visual.effects.${t.visual.effects[0].id}.${param}`]).toHaveLength(1)
      expect(t.keyframes[`visual.effects.${fx}.${param}`]).toBeUndefined()
      expect(t.visual.motionBlur).toEqual({ enabled: true, shutter: 0.5 })
    }
    expect(b.visual.effects[0].id).not.toBe(c.visual.effects[0].id)
  })

  it('removes optional fields the source lacks', () => {
    const p = baseProject()
    const a = vid(p, 0)
    delete a.visual.color
    const b = vid(p, S(10))
    b.visual.color!.wheels.gain.luma = 0.4
    pasteAttributes(p, [b.id], extractAttributes(a), ['adjust'])
    expect(b.visual.color).toBeUndefined()
    expect(validateProject(p)).toEqual([])
  })

  it('fits in/out animation presets to a shorter target', () => {
    const p = baseProject()
    const a = vid(p, 0)
    a.visual.animationIn = { preset: 'fade', duration: S(2) }
    a.visual.animationOut = { preset: 'zoom-out', duration: S(2) }
    a.visual.animationLoop = { preset: 'pulse', duration: S(1) }
    const b = vid(p, S(20))
    b.duration = S(3)
    pasteAttributes(p, [b.id], extractAttributes(a), ['animation'])
    expect(b.visual.animationIn!.preset).toBe('fade')
    expect(b.visual.animationOut!.preset).toBe('zoom-out')
    expect(b.visual.animationIn!.duration + b.visual.animationOut!.duration).toBeLessThanOrEqual(S(3))
    expect(b.visual.animationLoop).toEqual({ preset: 'pulse', duration: S(1) })
    const c = vid(p, S(30))
    pasteAttributes(p, [c.id], extractAttributes(a), ['animation'])
    expect(c.visual.animationIn!.duration).toBe(S(2))
  })

  it('text style keeps each target its own words and content', () => {
    const p = baseProject()
    const t = addTrack(p, 'text', 0)
    const a = addClip(p, createTextClip({ trackId: t.id, start: 0 }, { content: 'Source', color: '#ff0000', fontSize: 0.1 })) as TextClip
    a.text.stroke = { enabled: true, color: '#00ff00', width: 0.1 }
    const b = addClip(p, createTextClip({ trackId: t.id, start: S(10) }, { content: 'Target words' })) as TextClip
    b.text.words = [{ text: 'Target', start: 0, end: 10 }, { text: 'words', start: 10, end: 20 }]
    pasteAttributes(p, [b.id], extractAttributes(a), ['textStyle'])
    expect(b.text.content).toBe('Target words')
    expect(b.text.words).toHaveLength(2)
    expect(b.text.color).toBe('#ff0000')
    expect(b.text.fontSize).toBe(0.1)
    expect(b.text.stroke.enabled).toBe(true)
  })

  it('audio settings (volume keys, fades, EQ, denoise) paste onto audio and video clips', () => {
    const p = baseProject()
    const a = aud(p, 0)
    a.audio.volume = 0.5
    a.audio.fadeIn = S(1)
    a.audio.eq = [{ type: 'peaking', frequency: 1000, gain: 3, q: 1 }]
    a.audio.denoise = { enabled: true, strength: 0.8 }
    upsertKeyframe(a.keyframes, 'audio.volume', S(2), 0.2, 'linear')
    const b = aud(p, S(40))
    const v = vid(p, 0)
    pasteAttributes(p, [b.id, v.id], extractAttributes(a), ['audio'])
    for (const t of [b, v]) {
      expect(t.audio.eq).toEqual(a.audio.eq)
      expect(t.audio.denoise).toEqual({ enabled: true, strength: 0.8 })
      expect(t.audio.fadeIn).toBe(S(1))
      expect(t.keyframes['audio.volume']).toHaveLength(1)
    }
  })

  it('speed: constant speed and speed curves, applied before keyframes are clamped', () => {
    const p = baseProject()
    const a = vid(p, 0)
    a.speed = 2
    a.duration = S(5)
    const b = vid(p, S(20))
    upsertKeyframe(b.keyframes, 'visual.opacity', S(9), 0, 'linear')
    pasteAttributes(p, [b.id], extractAttributes(a), ['speed'])
    expect(b.speed).toBe(2)
    expect(b.duration).toBe(S(5))
    expect(b.keyframes['visual.opacity'].every((k) => k.time <= b.duration)).toBe(true)

    const c = vid(p, S(40))
    c.duration = S(4)
    const curve = { preset: 'ramp', points: [{ u: 0, speed: 1 }, { u: 1, speed: 2 }] }
    const src = vid(p, S(60))
    src.speedCurve = curve
    pasteAttributes(p, [c.id], extractAttributes(src), ['speed'])
    expect(c.speedCurve!.points).toHaveLength(2)
    expect(c.duration * c.speed).toBeCloseTo(S(4), -2) // source span kept
    expect(validateProject(p)).toEqual([])
  })

  it('speed that does not fit is reported and the rest still pastes', () => {
    const p = baseProject()
    const src = vid(p, 0)
    src.speedCurve = { preset: 'slow', points: [{ u: 0, speed: 0.2 }, { u: 1, speed: 0.2 }] }
    src.visual.filter = { presetId: 'mono', intensity: 1 }
    const b = vid(p, S(20))
    b.duration = S(2)
    vid(p, S(22)) // blocks b from growing
    const r = pasteAttributes(p, [b.id], extractAttributes(src), ['speed', 'filter'])
    expect(r.changed).toEqual([b.id])
    expect(r.skipped.some((s) => s.group === 'speed')).toBe(true)
    expect(b.visual.filter).toEqual({ presetId: 'mono', intensity: 1 })
    expect(b.speedCurve ?? null).toBeNull()
  })

  it('skips groups a target lacks and clips on locked tracks; throws when nothing applies', () => {
    const p = baseProject()
    const a = styledSource(p)
    const au = aud(p, 0)
    const b = vid(p, S(10))
    const lockedTrack = addTrack(p, 'video', 0)
    const l = vid(p, 0, lockedTrack.id)
    lockedTrack.locked = true
    const r = pasteAttributes(p, [au.id, l.id, b.id], extractAttributes(a), ['filter'])
    expect(r.changed).toEqual([b.id])
    expect(r.skipped.map((s) => s.clipId).sort()).toEqual([au.id, l.id].sort())
    expect(l.visual.filter).toBeNull()
    expect(() => pasteAttributes(p, [au.id], extractAttributes(a), ['filter'])).toThrow()
    expect(() => pasteAttributes(p, [b.id], extractAttributes(a), [])).toThrow()
  })

  it('pasting transform detaches motion-tracking and follow-cam', () => {
    const p = baseProject()
    const a = styledSource(p)
    const b = vid(p, S(10))
    b.trackingLink = { sourceClipId: 'x', offsetX: 0, offsetY: 0, followScale: false }
    b.followCam = { smoothing: 0.5, zoom: 1.2 }
    const c = vid(p, S(20))
    c.trackingLink = { sourceClipId: 'x', offsetX: 0, offsetY: 0, followScale: false, target: 'mask' }
    pasteAttributes(p, [b.id, c.id], extractAttributes(a), ['transform'])
    expect(b.trackingLink).toBeNull()
    expect(b.followCam).toBeNull()
    expect(c.trackingLink).not.toBeNull()
  })

  it('compatibleGroups intersects the snapshot with the target', () => {
    const p = baseProject()
    const a = styledSource(p)
    const snap = extractAttributes(a, ['filter', 'audio', 'chromaKey'])
    expect(compatibleGroups(snap, aud(p, 0))).toEqual(['audio'])
    const t = addTrack(p, 'text', 0)
    expect(compatibleGroups(snap, addClip(p, createTextClip({ trackId: t.id, start: 0 })))).toEqual(['filter'])
  })

  it('applyGroupToClip refuses speed and groups the clip lacks', () => {
    const p = baseProject()
    const a = vid(p, 0)
    expect(() => applyGroupToClip(a, 'speed', extractGroup(a, 'speed')!)).toThrow()
    expect(applyGroupToClip(aud(p, 0), 'filter', extractGroup(a, 'filter')!)).toBe(false)
  })
})

describe('apply to all', () => {
  it('sets the filter on every other clip of the same kind on the track, one undo step', () => {
    const p = baseProject()
    const a = styledSource(p)
    const others = [vid(p, S(10)), img(p, S(20)), vid(p, S(30))]
    const t = addTrack(p, 'text', 0)
    const text = addClip(p, createTextClip({ trackId: t.id, start: 0 }))
    const otherTrack = addTrack(p, 'video', 0)
    const overlay = vid(p, 0, otherTrack.id)
    expect(applyToAllTargets(p, a.id, 'filter').sort()).toEqual(others.map((o) => o.id).sort())
    const store = createEditorStore(p)
    const r = store.getState().apply('Apply filter to all', (d) => applyGroupToAll(d, a.id, 'filter'))
    expect(r).toEqual({ ok: true, value: 3 })
    const s = store.getState().project
    for (const o of others) expect((s.clips[o.id] as VideoClip).visual.filter).toEqual({ presetId: 'film-warm', intensity: 0.6 })
    expect((s.clips[text.id] as TextClip).visual.filter).toBeNull()
    expect((s.clips[overlay.id] as VideoClip).visual.filter).toBeNull()
    expect(s.clips[others[0].id]).not.toBe(undefined)
    expect((s.clips[others[0].id] as VideoClip).visual.transform.scaleX).toBe(1) // only the filter
    expect(store.getState().history.past).toHaveLength(1)
  })

  it('audio apply-to-all on an audio track; errors when alone', () => {
    const p = baseProject()
    const a = aud(p, 0)
    a.audio.denoise = { enabled: true, strength: 0.7 }
    const b = aud(p, S(40))
    expect(applyGroupToAll(p, a.id, 'audio')).toBe(1)
    expect(b.audio.denoise.strength).toBe(0.7)
    const q = baseProject()
    const solo = aud(q, 0)
    expect(() => applyGroupToAll(q, solo.id, 'audio')).toThrow(/no other clips/)
    expect(() => applyGroupToAll(q, solo.id, 'filter')).toThrow()
    expect(() => applyGroupToAll(q, 'missing', 'filter')).toThrow()
  })

  it('text style apply-to-all on a text track', () => {
    const p = baseProject()
    const t = addTrack(p, 'text', 0)
    const a = addClip(p, createTextClip({ trackId: t.id, start: 0 }, { content: 'A', color: '#123456' })) as TextClip
    const b = addClip(p, createTextClip({ trackId: t.id, start: S(10) }, { content: 'B' })) as TextClip
    const sh = addClip(p, createShapeClip({ trackId: t.id, start: S(20) }))
    expect(applyToAllTargets(p, a.id, 'textStyle')).toEqual([b.id])
    expect(applyGroupToAll(p, a.id, 'textStyle')).toBe(1)
    expect(b.text.color).toBe('#123456')
    expect(b.text.content).toBe('B')
    expect(sh.type).toBe('shape')
  })
})

describe('multi-clip helpers', () => {
  it('commonValue returns the shared value or MIXED', () => {
    const p = baseProject()
    const a = vid(p, 0)
    const b = vid(p, S(10))
    expect(commonValue([a, b], (c) => (c as VideoClip).visual.opacity)).toBe(1)
    b.visual.opacity = 0.5
    expect(commonValue([a, b], (c) => (c as VideoClip).visual.opacity)).toBe(MIXED)
    expect(commonValue([a, b], (c) => (c as VideoClip).visual.filter)).toBeNull()
    expect(commonValue([], () => 1)).toBeUndefined()
  })

  it('sharedGroups is the intersection', () => {
    const p = baseProject()
    expect(sharedGroups([vid(p, 0), aud(p, 0)])).toEqual(['speed', 'audio'])
    expect(sharedGroups([vid(p, S(10)), img(p, S(20))])).toEqual(['transform', 'blend', 'style', 'adjust', 'filter', 'effects', 'animation', 'mask', 'chromaKey'])
    expect(sharedGroups([])).toEqual([])
  })
})

describe('multi-clip edits', () => {
  it('sets a value on all clips in one undo step; merges slider drags', async () => {
    const { setAnimatableOnClips, editClips, animatableAt } = await import('@core/timeline/attributes')
    const p = baseProject()
    const ids = [vid(p, 0).id, vid(p, S(10)).id, img(p, S(20)).id]
    const store = createEditorStore(p)
    store.getState().apply('Opacity', (d) => setAnimatableOnClips(d, ids, 'visual.opacity', 0.7, 0), { mergeKey: 'drag-1' })
    store.getState().apply('Opacity', (d) => setAnimatableOnClips(d, ids, 'visual.opacity', 0.5, 0), { mergeKey: 'drag-1' })
    for (const id of ids) expect((store.getState().project.clips[id] as VideoClip).visual.opacity).toBe(0.5)
    expect(store.getState().history.past).toHaveLength(1)
    store.getState().undo()
    for (const id of ids) expect((store.getState().project.clips[id] as VideoClip).visual.opacity).toBe(1)
    // A clip animating the property gets a key at the playhead instead.
    const q = baseProject()
    const a = vid(q, 0)
    const b = vid(q, S(10))
    upsertKeyframe(a.keyframes, 'visual.opacity', 0, 1, 'linear')
    upsertKeyframe(a.keyframes, 'visual.opacity', S(4), 0, 'linear')
    setAnimatableOnClips(q, [a.id, b.id], 'visual.opacity', 0.3, S(2))
    expect(a.keyframes['visual.opacity']).toHaveLength(3)
    expect(animatableAt(a, 'visual.opacity', S(2))).toBeCloseTo(0.3)
    expect(a.visual.opacity).toBe(1)
    expect(b.visual.opacity).toBe(0.3)
    // Audio clips have no opacity: skipped; nothing applicable throws.
    const au = aud(q, 0)
    expect(setAnimatableOnClips(q, [a.id, au.id], 'visual.opacity', 0.2, 0)).toBe(1)
    expect(() => setAnimatableOnClips(q, [au.id], 'visual.opacity', 0.2, 0)).toThrow()
    expect(setAnimatableOnClips(q, [au.id], 'audio.volume', 0.5, 0)).toBe(1)
    expect(au.audio.volume).toBe(0.5)
    // Locked tracks are left alone.
    const t = addTrack(q, 'video', 0)
    const l = vid(q, 0, t.id)
    t.locked = true
    expect(() => editClips(q, [l.id], (c) => void (c.name = 'x'))).toThrow(/locked/)
    expect(editClips(q, [l.id, b.id], (c) => void (c.name = 'x'))).toBe(1)
    expect(l.name).not.toBe('x')
  })
})
