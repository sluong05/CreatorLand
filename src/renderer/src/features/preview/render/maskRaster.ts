/**
 * Coverage bytes for rasterized masks (star, polygon, heart, text, pen): fill
 * the shape with Canvas2D into a bounded alpha grid, then turn it into
 * feathered / expanded coverage with core/mask/sdf.ts. The GPU processor
 * uploads the bytes as a texture, the CPU processor reads them directly, so
 * both paths (and export) use identical mask pixels.
 *
 * Results are cached by mask parameters + size: a static mask is computed once,
 * an animated one once per distinct frame.
 */
import { maskUnitPath, maskWithDefaults, pathToLayer, tracePath, type FullMask } from '@core/mask/shapes'
import { coverageFromDistance, planMaskGrid, signedDistance } from '@core/mask/sdf'
import type { ExtraMask, Mask, MaskShape } from '@core/model/types'
import { combinedMaskCoverage } from '@core/mask/combine'

/** Shader id per mask shape (raster shapes share 5). */
export const MASK_SHADER_ID: Record<string, number> = { none: 0, rectangle: 1, ellipse: 2, linear: 3, mirror: 4, star: 5, polygon: 5, heart: 5, text: 5, pen: 5 }

/**
 * What the pixel pass applies as the layer's mask at w×h: an analytic shape id
 * (1..4, computed in the shader / CPU loop), or a coverage grid (shape 5) for
 * raster shapes and for several masks combined (MK-017, invert already baked in).
 */
export function maskPlan(mask: Mask, masks: readonly ExtraMask[] | undefined, w: number, h: number): { shape: number; cov: Uint8Array | null; invert: boolean } {
  if (masks?.length) return { shape: 5, cov: combinedMaskCoverage(mask, masks, w, h, rasterMaskCoverage), invert: false }
  const shape = MASK_SHADER_ID[effectiveMaskShape(mask)] ?? 0
  return { shape, cov: shape === 5 ? rasterMaskCoverage(mask, w, h) : null, invert: !!mask.invert }
}

/** The shape actually rendered: an empty pen path or blank text mask shows the whole layer. */
export function effectiveMaskShape(m: Mask): MaskShape {
  if (m.shape === 'pen' && (m.points?.length ?? 0) < 3) return 'none'
  if (m.shape === 'text' && !(m.text ?? 'TEXT').trim()) return 'none'
  return m.shape
}

const cache = new Map<string, Uint8Array>()
const CACHE_MAX = 12
let scratch: OffscreenCanvas | HTMLCanvasElement | null = null

function canvas(w: number, h: number): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D {
  if (!scratch) scratch = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas')
  if (scratch.width !== w || scratch.height !== h) {
    scratch.width = w
    scratch.height = h
  }
  const ctx = scratch.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null
  if (!ctx) throw new Error('2D canvas unavailable')
  return ctx
}

function drawText(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, m: FullMask, w: number, h: number): void {
  const lines = m.text.split('\n')
  const size = 100
  ctx.font = `${m.bold ? 800 : 400} ${size}px ${m.fontFamily}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  let textW = 1
  let ascent = size * 0.8
  let descent = size * 0.2
  for (const l of lines) {
    const t = ctx.measureText(l || ' ')
    textW = Math.max(textW, t.width)
    if (t.actualBoundingBoxAscent) ascent = Math.max(ascent, t.actualBoundingBoxAscent)
    if (t.actualBoundingBoxDescent) descent = Math.max(descent, t.actualBoundingBoxDescent)
  }
  const lineH = size * 1.15
  const textH = ascent + descent + lineH * (lines.length - 1)
  const boxW = Math.abs(m.width * w)
  const boxH = Math.abs(m.height * h)
  const s = Math.min(boxW / textW, boxH / textH)
  if (!(s > 0)) return
  ctx.save()
  ctx.translate(m.centerX * w, m.centerY * h)
  ctx.rotate((m.rotation * Math.PI) / 180)
  ctx.scale(s, s)
  const top = -textH / 2 + ascent
  lines.forEach((l, i) => ctx.fillText(l, 0, top + i * lineH))
  ctx.restore()
}

/** Coverage (0..255, w×h, row 0 = top) for a raster mask, without invert. */
export function rasterMaskCoverage(mask: Mask, w: number, h: number): Uint8Array {
  const m = maskWithDefaults(mask)
  const minDim = Math.min(w, h)
  const featherPx = Math.max(0, m.feather) * minDim
  const expansionPx = m.expansion * minDim
  const key = JSON.stringify([m.shape, m.centerX, m.centerY, m.width, m.height, m.rotation, m.feather, m.expansion, m.roundness, m.sides, m.innerRadius, m.shape === 'text' ? [m.text, m.fontFamily, m.bold] : 0, m.shape === 'pen' ? m.points : 0, w, h])
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  // Sharp masks: the canvas's own anti-aliased fill at full size is the exact
  // coverage. Feathered / expanded masks go through the distance field (its
  // ~half-pixel error disappears inside the feather ramp).
  const sharp = featherPx <= 1 && Math.abs(expansionPx) < 0.25
  const g = sharp ? { scale: 1, innerW: w, innerH: h, pad: 0, gridW: w, gridH: h } : planMaskGrid(w, h, featherPx, expansionPx)
  const ctx = canvas(g.gridW, g.gridH)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, g.gridW, g.gridH)
  ctx.setTransform(g.innerW / w, 0, 0, g.innerH / h, g.pad, g.pad)
  ctx.fillStyle = '#fff'
  if (m.shape === 'text') drawText(ctx, m, w, h)
  else {
    ctx.beginPath()
    tracePath(ctx, pathToLayer(maskUnitPath(m), m, w, h))
    ctx.fill('nonzero')
  }
  const rgba = ctx.getImageData(0, 0, g.gridW, g.gridH).data
  const alpha = new Uint8Array(g.gridW * g.gridH)
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]
  const cov = sharp ? alpha : coverageFromDistance(signedDistance(alpha, g.gridW, g.gridH), g, w, h, featherPx, expansionPx)
  cache.set(key, cov)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  return cov
}
