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

describe('mask follows motion tracking (MK-019)', () => {
  it("a clip's circle mask follows its own tracked ball, including with the clip scaled and moved", async () => {
    const { attachToTrack, detachFromTrack, setClipTracking } = await import('@core/tracking/attach')
    const p = baseProject()
    const v = createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }) as VideoClip
    v.duration = S(2)
    addClip(p, v)
    const clip = p.clips[v.id] as VideoClip
    clip.visual.transform.scaleX = clip.visual.transform.scaleY = 0.5
    clip.visual.transform.x = 0.3
    clip.visual.mask = { ...clip.visual.mask, shape: 'ellipse', centerX: 0.5, centerY: 0.5, width: 0.1, height: 0.1 }
    // Ball moves from (0.2, 0.5) to (0.8, 0.5) of the source frame over 2 s.
    const samples = Array.from({ length: 61 }, (_, i) => ({ t: Math.round((i / 30) * 1e6), x: 0.2 + (0.6 * i) / 60, y: 0.5, w: 0.05, h: 0.05, confidence: 1 }))
    setClipTracking(p, clip.id, { region: { x: 0.2, y: 0.5, w: 0.05, h: 0.05 }, startTime: 0, samples })
    expect(() => attachToTrack(p, clip.id, clip.id, { at: 0 })).toThrow()
    attachToTrack(p, clip.id, clip.id, { at: 0, target: 'mask' })
    expect(clip.trackingLink?.target).toBe('mask')
    // Offset kept from attach time: mask centre 0.5 vs ball 0.2 → +0.3 in layer units.
    for (const t of [S(0.5), S(1), S(1.5)]) {
      const L = resolveFrame(p, t).layers[0]
      const ball = 0.2 + 0.6 * (t / S(2))
      expect(L.mask.centerX).toBeCloseTo(ball + 0.3, 2)
      expect(L.mask.centerY).toBeCloseTo(0.5, 3)
      // The layer itself does not move.
      expect(L.box.cx).toBeCloseTo(0.3 * 1920, 3)
    }
    detachFromTrack(p, clip.id)
    expect(clip.keyframes['visual.mask.centerX']).toBeUndefined()
    expect(clip.trackingLink).toBeNull()
  })
})

describe('cutout stroke styles (MK-015) and stylize effects (FX-016)', async () => {
  const { applyLookCpu, pixelEffects } = await import('@core/effects/look')
  const { createEffect } = await import('@core/effects/catalog')
  type FxType = Parameters<typeof createEffect>[0]
  const W = 60
  const H = 40
  const look = (type: FxType, params: Record<string, number>) => {
    const e = createEffect(type)
    Object.assign(e.params, params)
    return { lut: null, lutMix: 0, effects: pixelEffects([e]), time: 0 }
  }
  const disc = () => {
    const d = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) d.set((x - 30) ** 2 + (y - 20) ** 2 < 64 ? [220, 30, 30, 255] : [0, 0, 0, 0], (y * W + x) * 4)
    return d
  }
  const px = (d: Uint8ClampedArray, x: number, y: number) => Array.from(d.slice((y * W + x) * 4, (y * W + x) * 4 + 4))
  it('offset stroke draws a shifted copy of the silhouette only outside the subject', () => {
    const d = disc()
    // distance 0.25 of the height (10 px) at 0° → shifted 10 px right.
    applyLookCpu(d, W, H, look('body-offset', { hue: 240, distance: 0.1, angle: 0, opacity: 1 }))
    expect(px(d, 30, 20)).toEqual([220, 30, 30, 255]) // subject untouched
    const shifted = px(d, 30 + 10, 20) // outside the disc, inside the shifted copy
    expect(shifted[3]).toBe(255)
    expect(shifted[2]).toBeGreaterThan(200)
    expect(shifted[0]).toBeLessThan(40)
    expect(px(d, 30 - 10, 20)[3]).toBe(0) // the other side stays clear
    expect(px(d, 30 + 19, 20)[3]).toBe(0) // past the copy
  })
  it('dashed outline alternates drawn and empty segments around the subject', () => {
    const d = disc()
    applyLookCpu(d, W, H, look('body-dashed', { hue: 60, width: 0.12, dashes: 8, gap: 0.5 }))
    expect(px(d, 30, 20)).toEqual([220, 30, 30, 255])
    // Pixels in a thin ring just outside the disc: some drawn, some empty.
    let on = 0
    let off = 0
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const r = Math.hypot(x - 30, y - 20)
        if (r < 8.1 || r > 8.9) continue
        const a = px(d, x, y)[3]
        if (a > 200) on++
        else if (a === 0) off++
      }
    expect(on).toBeGreaterThan(12)
    expect(off).toBeGreaterThan(12)
  })
  it('sketch, cartoon and oil paint change a picture deterministically and keep it opaque', () => {
    const src = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) src.set([x < 30 ? 40 : 210, (y * 6) % 255, (x * 4) % 255, 255], (y * W + x) * 4)
    for (const t of ['sketch', 'cartoon'] as FxType[]) {
      const a = src.slice()
      applyLookCpu(a, W, H, look(t, {}))
      const b = src.slice()
      applyLookCpu(b, W, H, look(t, {}))
      expect(Array.from(a)).toEqual(Array.from(b))
      let dsum = 0
      for (let i = 0; i < a.length; i++) dsum += Math.abs(a[i] - src[i])
      expect(dsum / a.length, t).toBeGreaterThan(1)
      for (let i = 3; i < a.length; i += 4) expect(a[i]).toBe(255)
    }
    // Oil paint smooths noise (Kuwahara) on a larger frame.
    const N = 200
    const noise = new Uint8ClampedArray(N * N * 4)
    for (let i = 0; i < N * N; i++) {
      const v = (Math.sin(i * 12.9898) * 43758.5453) % 1
      noise.set([128 + Math.round(v * 100), 128, 128, 255], i * 4)
    }
    const op = noise.slice()
    applyLookCpu(op, N, N, look('oil-paint', { brush: 0.012, amount: 1 }))
    let od = 0
    for (let i = 0; i < op.length; i += 4) od += Math.abs(op[i] - noise[i])
    expect(od / (N * N)).toBeGreaterThan(5)
    for (let i = 3; i < op.length; i += 4) expect(op[i]).toBe(255)
    // Sketch draws a dark line on the vertical edge and leaves flat areas light.
    const s = src.slice()
    applyLookCpu(s, W, H, look('sketch', { lines: 3, shading: 0, amount: 1 }))
    expect(px(s, 30, 3)[0]).toBeLessThan(80)
    expect(px(s, 10, 3)[0]).toBeGreaterThan(150)
    // Cartoon inks the same edge black.
    const c = src.slice()
    applyLookCpu(c, W, H, look('cartoon', { edges: 0.9, levels: 4, amount: 1 }))
    expect(px(c, 30, 3)[0]).toBeLessThan(60)
  })
})

describe('Adjust fade + grain (CO-005), offset wheel (CO-009), skin protection (CO-022)', async () => {
  const { adjustPixel, adjustValues } = await import('@core/effects/adjust')
  const { applyGradePixel, createColorGrade, gradeUniforms, skinWeight } = await import('@core/effects/colorGrade')
  const sat = (c: ArrayLike<number>) => {
    const mx = Math.max(c[0], c[1], c[2])
    return mx > 0 ? (mx - Math.min(c[0], c[1], c[2])) / mx : 0
  }
  it('fade 30% raises pure black to about 0.1 and keeps white', () => {
    const a = adjustValues({ fade: 0.3 })
    const black = [0, 0, 0]
    adjustPixel(a, black)
    expect(black[0]).toBeCloseTo(0.1, 3)
    const white = [1, 1, 1]
    adjustPixel(a, white)
    expect(white[0]).toBeCloseTo(1, 6)
  })
  it('offset wheel toward blue adds the same delta at every level', () => {
    const g = createColorGrade()
    g.wheels.offset = { x: Math.cos((240 * Math.PI) / 180) * 0.5, y: Math.sin((240 * Math.PI) / 180) * 0.5, luma: 0 }
    const u = gradeUniforms(g)!
    const deltas = [0.2, 0.5, 0.7].map((v) => {
      const o = [v, v, v]
      applyGradePixel(u, o)
      return [o[0] - v, o[1] - v, o[2] - v]
    })
    expect(deltas[0][2]).toBeGreaterThan(0.03)
    expect(deltas[0][0]).toBeLessThan(0)
    for (const d of deltas) for (let k = 0; k < 3; k++) expect(d[k]).toBeCloseTo(deltas[0][k], 6)
  })
  it('skin protection keeps a skin tone within 5% of its saturation at +100% saturation', () => {
    const skin = [224 / 255, 172 / 255, 140 / 255]
    expect(skinWeight(skin[0], skin[1], skin[2])).toBeGreaterThan(0.95)
    expect(skinWeight(0.1, 0.3, 0.9)).toBe(0) // blue
    const on = skin.slice()
    adjustPixel(adjustValues({ saturation: 1, skinProtect: 1 }), on)
    expect(Math.abs(sat(on) - sat(skin)) / sat(skin)).toBeLessThan(0.05)
    const off = skin.slice()
    adjustPixel(adjustValues({ saturation: 1 }), off)
    expect(sat(off)).toBeGreaterThan(sat(skin) * 1.3)
    // Other colours are still saturated.
    const blue = [0.3, 0.4, 0.7]
    adjustPixel(adjustValues({ saturation: 1, skinProtect: 1 }), blue)
    expect(sat(blue)).toBeGreaterThan(sat([0.3, 0.4, 0.7]) * 1.3)
    // HSL changes skip skin too.
    const g = createColorGrade()
    g.hsl.orange.saturation = 1
    g.hsl.red.saturation = 1
    const u = gradeUniforms(g)!
    const h1 = skin.slice()
    applyGradePixel({ ...u, skinProtect: 1 }, h1)
    expect(Math.abs(sat(h1) - sat(skin)) / sat(skin)).toBeLessThan(0.05)
    const h0 = skin.slice()
    applyGradePixel(u, h0)
    expect(sat(h0)).toBeGreaterThan(sat(skin) * 1.1)
  })
  it('migration fills fade / grain / skin protection and the offset wheel', () => {
    const { p, clip } = imageProject()
    const a = clip.visual.adjustments as unknown as Record<string, unknown>
    delete a.fade
    delete a.grain
    delete a.skinProtect
    clip.visual.color = createColorGrade()
    delete (clip.visual.color.wheels as unknown as Record<string, unknown>).offset
    const out = migrateProject(JSON.parse(JSON.stringify(p)))
    const c = out.clips[clip.id] as ImageClip
    expect(c.visual.adjustments.fade).toBe(0)
    expect(c.visual.adjustments.grain).toBe(0)
    expect(c.visual.color!.wheels.offset).toEqual({ x: 0, y: 0, luma: 0 })
  })
})

describe('direct export plan sees the new compositing features', async () => {
  const { plainBaseProblem } = await import('@core/export/directPlan')
  it('a video with extra masks, a luma key or a track matte is rendered by the app', () => {
    const p = baseProject()
    const v = createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }) as VideoClip
    addClip(p, v)
    const frame = () => resolveFrame(p, S(1))
    expect(plainBaseProblem(frame().layers[0], frame())).toBeNull()
    const c = p.clips[v.id] as VideoClip
    addExtraMask(c, 'ellipse', 'add')
    expect(plainBaseProblem(frame().layers[0], frame())).toBe('video mask or chroma key')
    delete c.visual.masks
    c.visual.lumaKey = { enabled: true, threshold: 0.1, softness: 0.1, invert: false }
    expect(plainBaseProblem(frame().layers[0], frame())).toBe('video mask or chroma key')
    delete c.visual.lumaKey
    c.visual.trackMatte = { mode: 'alpha', invert: true }
    expect(plainBaseProblem(frame().layers[0], frame())).toBe('track matte')
  })
})

describe('straighten (VE-012)', async () => {
  const { straightenCover } = await import('@core/composition/resolve')
  const { layerCorners } = await import('@core/composition/geometry')
  it('rotates and zooms just enough that the picture covers its own box (no empty corners)', () => {
    expect(straightenCover(0, 16 / 9)).toBe(1)
    const p = baseProject()
    const v = createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }) as VideoClip
    addClip(p, v)
    const c = p.clips[v.id] as VideoClip
    c.visual.transform.straighten = 5
    const L = resolveFrame(p, S(1)).layers[0]
    expect(L.box.rotation).toBeCloseTo(5, 6)
    // Every canvas corner is inside the rotated picture.
    const r = (-5 * Math.PI) / 180
    for (const [x, y] of [[0, 0], [1920, 0], [0, 1080], [1920, 1080]]) {
      const dx = x - L.box.cx
      const dy = y - L.box.cy
      const lx = dx * Math.cos(r) - dy * Math.sin(r)
      const ly = dx * Math.sin(r) + dy * Math.cos(r)
      expect(Math.abs(lx)).toBeLessThanOrEqual(L.box.width / 2 + 1e-6)
      expect(Math.abs(ly)).toBeLessThanOrEqual(L.box.height / 2 + 1e-6)
    }
    // ...and only just: one corner touches an edge.
    const k = L.box.width / 1920
    expect(k).toBeCloseTo(Math.cos((5 * Math.PI) / 180) + Math.sin((5 * Math.PI) / 180) * (16 / 9), 6)
    expect(layerCorners(L.box)).toHaveLength(4)
    // Keyframable: 0 → 10° over 2 s.
    upsertKeyframe(c.keyframes, 'visual.transform.straighten', 0, 0)
    upsertKeyframe(c.keyframes, 'visual.transform.straighten', S(2), 10)
    expect(resolveFrame(p, S(1)).layers[0].box.rotation).toBeCloseTo(5, 4)
  })
})

describe('motion path (KF-013)', async () => {
  const { motionPath, moveMotionKey } = await import('@core/animation/motionPath')
  it('a clip with 3 position keys gives a path through 3 dots; dragging a dot moves that key', () => {
    const { clip } = imageProject()
    expect(motionPath(clip, 1920, 1080)).toBeNull()
    upsertKeyframe(clip.keyframes, 'visual.transform.x', 0, 0.2)
    upsertKeyframe(clip.keyframes, 'visual.transform.x', S(1), 0.5)
    upsertKeyframe(clip.keyframes, 'visual.transform.x', S(2), 0.8)
    upsertKeyframe(clip.keyframes, 'visual.transform.y', 0, 0.5)
    upsertKeyframe(clip.keyframes, 'visual.transform.y', S(1), 0.2)
    upsertKeyframe(clip.keyframes, 'visual.transform.y', S(2), 0.5)
    const mp = motionPath(clip, 1000, 1000)!
    expect(mp.keys.map((k) => [k.x, k.y])).toEqual([
      [200, 500],
      [500, 200],
      [800, 500]
    ])
    expect(mp.points.length).toBeGreaterThan(50)
    expect(mp.points[0]).toEqual({ x: 200, y: 500 })
    expect(mp.points[mp.points.length - 1]).toEqual({ x: 800, y: 500 })
    moveMotionKey(clip, S(1), 0.55, 0.3)
    const after = motionPath(clip, 1000, 1000)!
    expect(after.keys[1].x).toBeCloseTo(550, 6)
    expect(after.keys[1].y).toBeCloseTo(300, 6)
    expect(clip.keyframes['visual.transform.x']).toHaveLength(3)
  })
})

describe('canvas background image / pattern (VE-024)', () => {
  // Imported lazily so the describe above stays independent.
  const load = async () => ({ ...(await import('@core/composition/canvasBackground')), ...(await import('@core/media/library')), ...(await import('@core/export/directPlan')) })
  it('validates patterns and photos; a missing photo or bad pattern resolves to black', async () => {
    const m = await load()
    const { p, clip } = imageProject()
    expect(() => m.setProjectBackground(p, { type: 'pattern', pattern: 'nope' as never, color: '#000000', color2: '#ffffff' })).toThrow()
    expect(() => m.setProjectBackground(p, { type: 'pattern', pattern: 'dots', color: 'red', color2: '#ffffff' })).toThrow()
    expect(() => m.setProjectBackground(p, { type: 'image', mediaId: 'med_v' })).toThrow(/photo/)
    m.setProjectBackground(p, { type: 'pattern', pattern: 'dots', color: '#AABBCC', color2: '#000000' })
    expect(p.settings.background).toEqual({ type: 'pattern', pattern: 'dots', color: '#aabbcc', color2: '#000000' })
    m.setProjectBackground(p, { type: 'image', mediaId: 'med_i' })
    expect(resolveFrame(p, S(1)).background).toEqual({ type: 'image', mediaId: 'med_i' })
    // Clip override wins while the clip is the bottom picture.
    m.setClipCanvasBackground(p, [clip.id], { type: 'pattern', pattern: 'grid', color: '#111111', color2: '#222222' })
    expect(resolveFrame(p, S(1)).background.type).toBe('pattern')
    expect(() => m.setClipCanvasBackground(p, [clip.id], { type: 'image', mediaId: 'nope' })).toThrow()
    p.settings.background = { type: 'image', mediaId: 'gone' }
    expect(resolveFrame(p, S(10)).background).toEqual({ type: 'color', color: '#000000' })
  })
  it('a background photo counts as used: removal is refused, or with clips it falls back to black', async () => {
    const m = await load()
    const p = baseProject()
    m.setProjectBackground(p, { type: 'image', mediaId: 'med_i' })
    expect(m.usedMediaIds(p).has('med_i')).toBe(true)
    expect(m.mediaInUse(p, ['med_i', 'med_v'])).toEqual(['med_i'])
    expect(m.mediaUsedInRange(p, { start: 0, end: S(1) }).map((x) => x.id)).toContain('med_i')
    expect(() => m.removeMediaAssets(p, ['med_i'])).toThrow()
    m.removeMediaAssets(p, ['med_i'], { withClips: true })
    expect(p.settings.background).toEqual({ type: 'color', color: '#000000' })
    expect(p.media.med_i).toBeUndefined()
  })
  it('direct (FFmpeg) export is refused where a pattern or photo shows; pattern painter covers the canvas', async () => {
    const m = await load()
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    v.visual.transform.scaleX = v.visual.transform.scaleY = 0.5
    const at = (i: number) => i * 33_333
    m.setProjectBackground(p, { type: 'color', color: '#000000' })
    const plain = m.planDirect(10, (i) => resolveFrame(p, at(i)), at, { maxRenderedShare: 0 })
    m.setProjectBackground(p, { type: 'pattern', pattern: 'stripes', color: '#000000', color2: '#ffffff' })
    const pat = m.planDirect(10, (i) => resolveFrame(p, at(i)), at, { maxRenderedShare: 0 })
    expect(plain.ok).toBe(true)
    expect(pat.ok).toBe(false)
    if (!pat.ok) expect(pat.reason).toMatch(/pattern or photo/)
    for (const pattern of m.BACKGROUND_PATTERNS.map((x) => x.id)) {
      const rects: number[][] = []
      const g = {
        fillStyle: '' as unknown,
        fillRect: (...a: number[]) => void rects.push(a),
        beginPath() {},
        arc() {},
        fill: () => void rects.push([]),
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} })
      }
      m.paintPattern(g, { type: 'pattern', pattern, color: '#000000', color2: '#ffffff' }, 1920, 1080)
      expect(rects[0]).toEqual([0, 0, 1920, 1080])
      expect(rects.length).toBeGreaterThan(pattern.includes('gradient') ? 1 : 5)
    }
  })
})

describe('photo slideshow builder (PH-022)', () => {
  const setup = async () => {
    const { buildSlideshow } = await import('@core/timeline/slideshow')
    const p = baseProject()
    for (let i = 0; i < 10; i++) p.media[`ph${i}`] = { ...p.media.med_i, id: `ph${i}`, name: `p${i}.jpg`, path: `/p/p${i}.jpg` }
    return { p, buildSlideshow, ids: Array.from({ length: 10 }, (_, i) => `ph${i}`) }
  }
  it('10 photos with a dissolve on every cut, on their own track, with alternating zoom', async () => {
    const { p, buildSlideshow, ids } = await setup()
    const clips = buildSlideshow(p, ids, { start: S(1), photoDuration: S(2), transition: { type: 'cross-dissolve', duration: S(0.5) }, motion: true })
    expect(clips).toHaveLength(10)
    const cs = clips.map((id) => p.clips[id] as ImageClip)
    expect(new Set(cs.map((c) => c.trackId)).size).toBe(1)
    expect(cs.map((c) => c.start)).toEqual(Array.from({ length: 10 }, (_, i) => S(1 + 2 * i)))
    expect(cs.every((c) => c.duration === S(2))).toBe(true)
    const trs = Object.values(p.transitions)
    expect(trs).toHaveLength(9)
    expect(trs.every((t) => t.type === 'cross-dissolve')).toBe(true)
    const sx = (c: ImageClip) => c.keyframes['visual.transform.scaleX'].map((k) => k.value)
    expect(sx(cs[0])[1]).toBeGreaterThan(sx(cs[0])[0])
    expect(sx(cs[1])[1]).toBeLessThan(sx(cs[1])[0])
  })
  it('refuses fewer than two photos and silly lengths; hard cuts without a transition', async () => {
    const { p, buildSlideshow, ids } = await setup()
    expect(() => buildSlideshow(p, ['ph0'], { start: 0, photoDuration: S(2), transition: null, motion: false })).toThrow(/two photos/)
    expect(() => buildSlideshow(p, ids, { start: 0, photoDuration: 1000, transition: null, motion: false })).toThrow(/length/)
    buildSlideshow(p, ['ph0', 'ph1', 'med_v'], { start: 0, photoDuration: S(1), transition: null, motion: false })
    expect(Object.keys(p.clips)).toHaveLength(2)
    expect(Object.keys(p.transitions)).toHaveLength(0)
  })
})

describe('photo frames (PH-018)', () => {
  it('sets / clears a frame, resolves it on the layer, refuses direct export; painter grows outward', async () => {
    const { setPhotoFrame, paintPhotoFrame, PHOTO_FRAME_STYLES } = await import('@core/composition/photoFrame')
    const { plainBaseProblem } = await import('@core/export/directPlan')
    const { p, clip } = imageProject()
    expect(() => setPhotoFrame(p, [clip.id], { style: 'nope' as never, color: '#ffffff' })).toThrow()
    setPhotoFrame(p, [clip.id], { style: 'instant', color: '#F6F3EC' })
    expect(p.clips[clip.id]).toMatchObject({ visual: { photoFrame: { style: 'instant', color: '#f6f3ec' } } })
    expect(resolveFrame(p, S(1)).layers[0].photoFrame?.style).toBe('instant')
    setPhotoFrame(p, [clip.id], null)
    expect((p.clips[clip.id] as ImageClip).visual.photoFrame).toBeUndefined()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: addTrack(p, 'video', 0).id, start: 0 })) as VideoClip
    setPhotoFrame(p, [v.id], { style: 'film', color: '#121212' })
    const f = resolveFrame(p, S(1))
    expect(plainBaseProblem(f.layers.find((l) => l.clipId === v.id)!, f, true)).toBe('photo frame')
    for (const s of PHOTO_FRAME_STYLES) {
      const rects: number[][] = []
      const g = { fillStyle: '' as unknown, strokeStyle: '' as unknown, lineWidth: 0, fillRect: (...a: number[]) => void rects.push(a), strokeRect() {}, beginPath() {}, roundRect: (...a: number[]) => void rects.push(a), fill() {} }
      paintPhotoFrame(g, { style: s.id, color: s.color }, 200, 100)
      const [x, y, w, h] = rects[0]
      expect(x).toBeLessThan(-100)
      expect(y).toBeLessThan(-50)
      expect(x + w).toBeGreaterThan(100)
      expect(y + h).toBeGreaterThan(50)
      if (s.id === 'instant') expect(y + h - 50).toBeGreaterThan(3 * (-50 - y))
    }
  })
})
