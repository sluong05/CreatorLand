/**
 * Multiple masks per clip (MK-017): `visual.mask` plus `visual.masks[]`, each
 * extra mask combined with what came before by Add (union), Subtract or
 * Intersect. The result is one coverage grid (0..255, row 0 = top) at the
 * pixel pass's output size; the GPU processor uploads it as its raster-mask
 * texture and the CPU processor reads it directly, so both paths (and export)
 * use identical bytes.
 *
 * Analytic shapes use the same formulas as the LayerProcessor shader
 * (pixel centres, smoothstep feather ramp); raster shapes (star, polygon,
 * heart, text) come from a supplied `raster(mask, w, h)` (the renderer's
 * Canvas2D + distance-field coverage), so this module stays DOM-free.
 */
import type { ExtraMask, Mask, MaskCombine, MaskShape } from '../model/types'
import { initialMaskGeometry, maskWithDefaults } from './shapes'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

function sdRoundBox(px: number, py: number, bx: number, by: number, r: number): number {
  const qx = Math.abs(px) - bx + r
  const qy = Math.abs(py) - by + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

/** Same ramp as the shader's `coverage()`. */
export function featherCoverage(sd: number, feather: number): number {
  const f = Math.max(feather, 1)
  return 1 - smoothstep(-f * 0.5, f * 0.5, sd)
}

export const MASK_COMBINE_MODES: { id: MaskCombine; label: string }[] = [
  { id: 'add', label: 'Add' },
  { id: 'subtract', label: 'Subtract' },
  { id: 'intersect', label: 'Intersect' }
]

/** Shapes an extra mask may have (pen paths are drawn on the preview and stay on the first mask). */
export const EXTRA_MASK_SHAPES: ReadonlySet<MaskShape> = new Set(['rectangle', 'ellipse', 'linear', 'mirror', 'star', 'polygon', 'heart', 'text'])

export type RasterCoverage = (m: Mask, w: number, h: number) => Uint8Array

/**
 * Coverage 0..1 of an analytic mask (rectangle / ellipse / linear / mirror)
 * at every pixel centre of a w×h grid, invert applied. Matches the shader.
 */
export function analyticCoverage(mask: Mask, w: number, h: number, out = new Float32Array(w * h)): Float32Array {
  const m = maskWithDefaults(mask)
  const rot = (-m.rotation * Math.PI) / 180
  const cs = Math.cos(rot)
  const sn = Math.sin(rot)
  const hx = Math.max(m.width * w * 0.5, 0.5)
  const hy = Math.max(m.height * h * 0.5, 0.5)
  const feather = m.feather * Math.min(w, h)
  const expand = m.expansion * Math.min(w, h)
  const rr = m.roundness * Math.min(hx, hy)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const qx0 = x + 0.5 - m.centerX * w
      const qy0 = y + 0.5 - m.centerY * h
      const qx = qx0 * cs - qy0 * sn
      const qy = qx0 * sn + qy0 * cs
      let sd: number
      if (m.shape === 'rectangle') sd = sdRoundBox(qx, qy, hx, hy, rr)
      else if (m.shape === 'ellipse') sd = (Math.hypot(qx / hx, qy / hy) - 1) * Math.min(hx, hy)
      else if (m.shape === 'linear') sd = qy
      else sd = Math.abs(qy) - hy
      const c = featherCoverage(sd - expand, feather)
      out[y * w + x] = m.invert ? 1 - c : c
    }
  }
  return out
}

function maskShapeActive(m: Mask): boolean {
  if (m.shape === 'none') return false
  if (m.shape === 'pen') return (m.points?.length ?? 0) >= 3
  if (m.shape === 'text') return !!(m.text ?? 'TEXT').trim()
  return true
}

/** Extra masks that draw something (a 'none' or unsupported shape is skipped). */
export function activeExtraMasks(masks: readonly ExtraMask[] | undefined): ExtraMask[] {
  return (masks ?? []).filter((m) => m && EXTRA_MASK_SHAPES.has(m.shape) && maskShapeActive(m))
}

/** Coverage 0..1 of one mask (invert applied). */
function maskCoverage(m: Mask, w: number, h: number, raster: RasterCoverage): Float32Array {
  if (m.shape === 'rectangle' || m.shape === 'ellipse' || m.shape === 'linear' || m.shape === 'mirror') return analyticCoverage(m, w, h)
  const bytes = raster(m, w, h)
  const out = new Float32Array(w * h)
  for (let i = 0; i < out.length; i++) out[i] = m.invert ? 1 - bytes[i] / 255 : bytes[i] / 255
  return out
}

/** Combine `next` into `acc` in place. */
export function combineInto(acc: Float32Array, next: Float32Array, mode: MaskCombine): void {
  for (let i = 0; i < acc.length; i++) {
    const a = acc[i]
    const b = next[i]
    acc[i] = mode === 'add' ? a + b - a * b : mode === 'subtract' ? a * (1 - b) : a * b
  }
}

const cache = new Map<string, Uint8Array>()
const CACHE_MAX = 8

/**
 * Combined coverage (0..255, w×h) of `primary` followed by `extras`. When the
 * primary mask is off, Add starts from nothing (the first mask shows only its
 * own area) and Subtract / Intersect start from the whole layer.
 */
export function combinedMaskCoverage(primary: Mask, extras: readonly ExtraMask[], w: number, h: number, raster: RasterCoverage): Uint8Array {
  const key = JSON.stringify([primary, extras, w, h])
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  let acc: Float32Array
  if (maskShapeActive(primary)) acc = maskCoverage(primary, w, h, raster)
  else acc = new Float32Array(w * h).fill(extras[0]?.mode === 'add' ? 0 : 1)
  for (const m of extras) combineInto(acc, maskCoverage(m, w, h, raster), m.mode)
  const out = new Uint8Array(w * h)
  for (let i = 0; i < out.length; i++) out[i] = Math.round(clamp01(acc[i]) * 255)
  cache.set(key, out)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  return out
}

/** Keyframable fields of an extra mask (paths `visual.masks.<id>.<field>`). */
export const EXTRA_MASK_ANIMATED = ['centerX', 'centerY', 'width', 'height', 'rotation', 'feather', 'expansion', 'roundness', 'innerRadius'] as const

/** Add an extra mask (MK-017) to a clip; returns its id. */
export function addExtraMask(clip: { visual: { masks?: ExtraMask[] } }, shape: MaskShape = 'ellipse', mode: MaskCombine = 'add'): string {
  const list = (clip.visual.masks ??= [])
  let n = list.length + 1
  while (list.some((m) => m.id === `m${n}`)) n++
  const id = `m${n}`
  const geo = initialMaskGeometry(shape)
  list.push({
    ...maskWithDefaults({ shape, centerX: 0.5, centerY: 0.5, width: 0.6, height: 0.6, rotation: 0, feather: 0, roundness: 0, invert: false, ...geo }),
    sides: shape === 'polygon' ? 6 : 5,
    id,
    mode
  })
  return id
}

/** Remove an extra mask and its keyframes. */
export function removeExtraMask(clip: { visual: { masks?: ExtraMask[] }; keyframes: Record<string, unknown> }, id: string): void {
  const list = clip.visual.masks
  if (!list) return
  clip.visual.masks = list.filter((m) => m.id !== id)
  if (!clip.visual.masks.length) delete clip.visual.masks
  const pre = `visual.masks.${id}.`
  for (const k of Object.keys(clip.keyframes)) if (k.startsWith(pre)) delete clip.keyframes[k]
}
