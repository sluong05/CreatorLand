/** Batch 3C compositing: multiple masks, track matte, luma key, keyframable keys, pixel blend modes, auto key colour. */
import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, resolveFrame, type ImageClip, type Project, type VideoClip } from '@core/index'
import { activeExtraMasks, addExtraMask, analyticCoverage, combinedMaskCoverage, removeExtraMask } from '@core/mask/combine'
import { blendPixelOver, pixelBlend } from '@core/effects/blendModes'
import { dominantKeyColor } from '@core/composition/keyPick'
import { getPath, setPath, upsertKeyframe } from '@core/model/keyframes'
import { migrateProject } from '@core/model/migrations'
import { describeProperty } from '@core/animation/properties'
import { applyTrackMattes } from '@core/composition/resolve'
import { attributeGroup, keyframePathInGroup } from '@core/timeline/attributes'
import type { ExtraMask, Mask } from '@core/model/types'
import { S, baseProject, videoTrack } from './fixtures'

const ellipse = (cx: number, extra: Partial<Mask> = {}): Mask => ({ shape: 'ellipse', centerX: cx, centerY: 0.5, width: 0.4, height: 0.4, rotation: 0, feather: 0, roundness: 0, invert: false, ...extra })
const noRaster = () => {
  throw new Error('no raster shapes here')
}
const at = (cov: ArrayLike<number>, w: number, x: number, y: number) => cov[y * w + x]

function imageProject(): { p: Project; clip: ImageClip } {
  const p = baseProject()
  const clip = createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 }) as ImageClip
  clip.duration = S(4)
  addClip(p, clip)
  return { p, clip: p.clips[clip.id] as ImageClip }
}

describe('multiple masks per clip (MK-017)', () => {
  const W = 100
  const H = 50
  it('analytic coverage matches the shader convention (pixel centres, invert)', () => {
    const c = analyticCoverage(ellipse(0.5), W, H)
    expect(at(c, W, 50, 25)).toBe(1)
    expect(at(c, W, 2, 2)).toBe(0)
    const inv = analyticCoverage(ellipse(0.5, { invert: true }), W, H)
    expect(at(inv, W, 50, 25)).toBe(0)
  })
  it('Add shows both shapes, Subtract cuts one out of the other, Intersect keeps the overlap', () => {
    const a = ellipse(0.35)
    const b: ExtraMask = { ...ellipse(0.65), id: 'm2', mode: 'add' }
    const add = combinedMaskCoverage(a, [b], W, H, noRaster)
    expect(at(add, W, 28, 25)).toBe(255) // left only
    expect(at(add, W, 72, 25)).toBe(255) // right only
    expect(at(add, W, 50, 25)).toBe(255) // overlap
    expect(at(add, W, 5, 5)).toBe(0)
    const sub = combinedMaskCoverage(a, [{ ...b, mode: 'subtract' }], W, H, noRaster)
    expect(at(sub, W, 28, 25)).toBe(255)
    expect(at(sub, W, 50, 25)).toBe(0)
    expect(at(sub, W, 72, 25)).toBe(0)
    const inter = combinedMaskCoverage(a, [{ ...b, mode: 'intersect' }], W, H, noRaster)
    expect(at(inter, W, 50, 25)).toBe(255)
    expect(at(inter, W, 28, 25)).toBe(0)
    expect(at(inter, W, 72, 25)).toBe(0)
  })
  it('with the first mask off, Add starts empty and Subtract starts from the whole layer', () => {
    const none: Mask = { ...ellipse(0.5), shape: 'none' }
    const add = combinedMaskCoverage(none, [{ ...ellipse(0.5), id: 'm2', mode: 'add' }], W, H, noRaster)
    expect(at(add, W, 50, 25)).toBe(255)
    expect(at(add, W, 2, 2)).toBe(0)
    const sub = combinedMaskCoverage(none, [{ ...ellipse(0.5), id: 'm2', mode: 'subtract' }], W, H, noRaster)
    expect(at(sub, W, 50, 25)).toBe(0)
    expect(at(sub, W, 2, 2)).toBe(255)
  })
  it('raster shapes come from the supplied rasterizer', () => {
    const raster = (_m: Mask, w: number, h: number) => new Uint8Array(w * h).fill(255)
    const cov = combinedMaskCoverage(ellipse(0.5), [{ ...ellipse(0.5), shape: 'star', id: 'm2', mode: 'intersect' }], W, H, raster)
    expect(at(cov, W, 50, 25)).toBe(255)
    expect(at(cov, W, 2, 2)).toBe(0)
  })
  it('add / remove masks, keyframes by id, resolver evaluates them', () => {
    const { p, clip } = imageProject()
    const id = addExtraMask(clip, 'rectangle', 'subtract')
    expect(clip.visual.masks).toHaveLength(1)
    expect(getPath(clip, `visual.masks.${id}.centerX`)).toBe(0.5)
    expect(setPath(clip, `visual.masks.${id}.width`, 0.3)).toBe(true)
    expect(clip.visual.masks![0].width).toBe(0.3)
    upsertKeyframe(clip.keyframes, `visual.masks.${id}.centerX`, 0, 0.2)
    upsertKeyframe(clip.keyframes, `visual.masks.${id}.centerX`, S(2), 0.8)
    const L = resolveFrame(p, S(1)).layers[0]
    expect(L.masks).toHaveLength(1)
    expect(L.masks![0].centerX).toBeCloseTo(0.5, 5)
    expect(L.masks![0].mode).toBe('subtract')
    expect(describeProperty(`visual.masks.${id}.centerX`, clip).label).toBe('Mask 2 X')
    removeExtraMask(clip, id)
    expect(clip.visual.masks).toBeUndefined()
    expect(Object.keys(clip.keyframes).some((k) => k.startsWith('visual.masks.'))).toBe(false)
    expect(resolveFrame(p, S(1)).layers[0].masks).toBeUndefined()
  })
  it('effect params are still addressed through params', () => {
    const { clip } = imageProject()
    clip.visual.effects.push({ id: 'fx1', type: 'grayscale', enabled: true, params: { amount: 0.4 } } as never)
    expect(getPath(clip, 'visual.effects.fx1.amount')).toBe(0.4)
  })
  it('migration keeps well-formed extra masks and fills id / mode / defaults', () => {
    const { p, clip } = imageProject()
    ;(clip.visual as unknown as { masks: unknown }).masks = [{ shape: 'ellipse', centerX: 0.3, centerY: 0.5, width: 0.2, height: 0.2, rotation: 0, feather: 0, roundness: 0, invert: false }, { bogus: true }, null]
    const out = migrateProject(JSON.parse(JSON.stringify(p)))
    const masks = (out.clips[clip.id] as ImageClip).visual.masks!
    expect(masks).toHaveLength(1)
    expect(masks[0].id).toBe('m1')
    expect(masks[0].mode).toBe('add')
    expect(masks[0].expansion).toBe(0)
    expect(activeExtraMasks(masks)).toHaveLength(1)
  })
  it('the Mask attribute group carries extra masks, their keys and the track matte', () => {
    const g = attributeGroup('mask')
    expect(g.fields).toContain('visual.masks')
    expect(g.fields).toContain('visual.trackMatte')
    expect(keyframePathInGroup(g, 'visual.masks.m1.centerX')).toBe(true)
    expect(keyframePathInGroup(attributeGroup('chromaKey'), 'visual.chromaKey.similarity')).toBe(true)
    expect(keyframePathInGroup(attributeGroup('filter'), 'visual.filter.intensity')).toBe(true)
  })
})

describe('keyframable keys and filter intensity (MK-007, KF-005, MK-021)', () => {
  it('chroma key strength / edges / spill keyframes are evaluated by the resolver', () => {
    const { p, clip } = imageProject()
    clip.visual.chromaKey.enabled = true
    upsertKeyframe(clip.keyframes, 'visual.chromaKey.similarity', 0, 0)
    upsertKeyframe(clip.keyframes, 'visual.chromaKey.similarity', S(2), 0.6)
    expect(resolveFrame(p, 0).layers[0].chromaKey.similarity).toBe(0)
    expect(resolveFrame(p, S(1)).layers[0].chromaKey.similarity).toBeCloseTo(0.3, 5)
    expect(resolveFrame(p, S(3)).layers[0].chromaKey.similarity).toBeCloseTo(0.6, 5)
  })
  it('luma key resolves only when enabled, with keyframed threshold', () => {
    const { p, clip } = imageProject()
    expect(resolveFrame(p, 0).layers[0].lumaKey).toBeUndefined()
    clip.visual.lumaKey = { enabled: true, threshold: 0.1, softness: 0.05, invert: false }
    upsertKeyframe(clip.keyframes, 'visual.lumaKey.threshold', 0, 0)
    upsertKeyframe(clip.keyframes, 'visual.lumaKey.threshold', S(2), 0.5)
    const lk = resolveFrame(p, S(1)).layers[0].lumaKey!
    expect(lk.threshold).toBeCloseTo(0.25, 5)
    expect(lk.softness).toBe(0.05)
  })
  it('filter intensity keyframes animate the filter mix', () => {
    const { p, clip } = imageProject()
    clip.visual.filter = { presetId: 'warm', intensity: 0.8 }
    expect(resolveFrame(p, S(1)).layers[0].filter!.intensity).toBe(0.8)
    upsertKeyframe(clip.keyframes, 'visual.filter.intensity', 0, 0)
    upsertKeyframe(clip.keyframes, 'visual.filter.intensity', S(2), 1)
    expect(resolveFrame(p, S(1)).layers[0].filter!.intensity).toBeCloseTo(0.5, 5)
    expect(describeProperty('visual.filter.intensity').label).toBe('Filter intensity')
  })
  it('auto key colour finds the green backdrop around a red subject', () => {
    const w = 60
    const h = 40
    const d = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const subject = x > 20 && x < 40 && y > 10 && y < 30
        d.set(subject ? [220, 30, 30, 255] : [0, 177, 64, 255], i)
      }
    expect(dominantKeyColor(d, w, h)).toBe('#00b140')
    expect(dominantKeyColor(new Uint8ClampedArray(w * h * 4).fill(128), w, h)).toBeNull()
  })
})

describe('track matte (MK-020)', () => {
  it('the layer above becomes the matte and is not drawn on its own', () => {
    const { p, clip } = imageProject()
    const top = addTrack(p, 'video', 0)
    const above = createClipForMedia(p.media.med_v, { trackId: top.id, start: 0 }) as VideoClip
    above.duration = S(4)
    addClip(p, above)
    expect(resolveFrame(p, S(1)).layers).toHaveLength(2)
    clip.visual.trackMatte = { mode: 'luma', invert: false }
    const f = resolveFrame(p, S(1))
    expect(f.layers).toHaveLength(1)
    expect(f.layers[0].clipId).toBe(clip.id)
    expect(f.layers[0].trackMatte).toEqual({ mode: 'luma', invert: false })
    expect(f.layers[0].matteLayer?.clipId).toBe(above.id)
    // No layer above at that time: no matte (the compositor then draws nothing unless inverted).
    const layers = [{ ...f.layers[0], matteLayer: undefined }]
    applyTrackMattes(layers)
    expect(layers[0].matteLayer).toBeUndefined()
  })
})

describe('pixel blend modes (MK-002)', () => {
  it('linear burn of 50% grey over 50% grey is black; subtract / divide', () => {
    expect(pixelBlend('linear-burn', 0.5, 0.5)).toBe(0)
    expect(pixelBlend('linear-burn', 0.8, 0.6)).toBeCloseTo(0.4, 6)
    expect(pixelBlend('subtract', 0.8, 0.3)).toBeCloseTo(0.5, 6)
    expect(pixelBlend('subtract', 0.2, 0.3)).toBe(0)
    expect(pixelBlend('divide', 0.25, 0.5)).toBe(0.5)
    expect(pixelBlend('divide', 0.8, 0.5)).toBe(1)
    expect(pixelBlend('divide', 0.2, 0)).toBe(1)
    const dst = new Uint8ClampedArray([128, 128, 128, 255])
    blendPixelOver(dst, new Uint8ClampedArray([128, 128, 128, 255]), 1, 'linear-burn')
    expect(Array.from(dst)).toEqual([1, 1, 1, 255])
    const half = new Uint8ClampedArray([200, 200, 200, 255])
    blendPixelOver(half, new Uint8ClampedArray([100, 100, 100, 255]), 0.5, 'subtract')
    // 0.5 × (200 − 100) + 0.5 × 200 = 150
    expect(half[0]).toBe(150)
    const onEmpty = new Uint8ClampedArray([0, 0, 0, 0])
    blendPixelOver(onEmpty, new Uint8ClampedArray([90, 20, 30, 255]), 1, 'divide')
    expect(Array.from(onEmpty)).toEqual([90, 20, 30, 255])
  })
})
