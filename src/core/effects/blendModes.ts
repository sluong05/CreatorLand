/**
 * Blend modes Canvas2D has no composite operation for (MK-002): Linear burn,
 * Subtract and Divide. The compositor draws the layer alone, then blends its
 * pixels onto the backdrop with this JS (W3C separable blending followed by
 * source-over), on both the GPU and CPU paths, so preview = export.
 * ("Add" is Canvas2D's 'lighter', i.e. linear dodge.)
 */
import type { BlendMode } from '../model/types'

export const PIXEL_BLENDS: ReadonlySet<BlendMode> = new Set(['linear-burn', 'subtract', 'divide'])

/** Separable blend function B(backdrop, source) of a pixel blend mode, channels 0..1. */
export function pixelBlend(mode: BlendMode, cb: number, cs: number): number {
  switch (mode) {
    case 'linear-burn':
      return Math.max(0, cb + cs - 1)
    case 'subtract':
      return Math.max(0, cb - cs)
    case 'divide':
      return cs <= 0 ? (cb > 0 ? 1 : 0) : Math.min(1, cb / cs)
    default:
      return cs
  }
}

/**
 * Blend straight-alpha RGBA `src` over straight-alpha RGBA `dst` in place
 * (same size), source alpha scaled by `opacity`.
 */
export function blendPixelOver(dst: Uint8ClampedArray, src: Uint8ClampedArray, opacity: number, mode: BlendMode): void {
  for (let i = 0; i < dst.length; i += 4) {
    const as = (src[i + 3] / 255) * opacity
    if (as <= 0) continue
    const ab = dst[i + 3] / 255
    const ao = as + ab * (1 - as)
    for (let k = 0; k < 3; k++) {
      const cs = src[i + k] / 255
      const cb = dst[i + k] / 255
      const co = as * (1 - ab) * cs + as * ab * pixelBlend(mode, cb, cs) + (1 - as) * ab * cb
      dst[i + k] = Math.round((co / ao) * 255)
    }
    dst[i + 3] = Math.round(ao * 255)
  }
}
