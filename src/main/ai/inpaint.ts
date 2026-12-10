/**
 * Object removal around LaMa (PH-011 / AI-030). LaMa takes a fixed 512 × 512
 * picture plus a 0/1 mask and returns the picture with the masked area
 * filled in (0..255). This file does everything around the network so the
 * full-resolution picture keeps its pixels outside the brushed area:
 *
 *  1. The mask is widened a little (anti-aliased object edges and shadows
 *     right at the stroke edge are removed too).
 *  2. A crop around the mask with generous context (≈2× its size) is scaled
 *     to 512² and filled in by the network.
 *  3. The result is scaled back and blended into the original only inside
 *     the feathered mask, so the rest of the picture stays bit-exact.
 *
 * For video, `steadyFill` blends each frame's fill with the previous one
 * where they barely differ (less flicker on a static area, real changes pass).
 */
import { maskBounds } from '../../core/ai/inpaintMask'

export const LAMA_SIZE = 512

/** One network pass: planar RGB 0..1 (3·S²) + mask 0/1 (S²) → planar RGB 0..255 (3·S²). */
export type InpaintRunner = (image: Float32Array, mask: Float32Array) => Promise<Float32Array>

/** Max of a square neighbourhood (radius r), separable. */
export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask
  const tmp = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r) && m < 255; k++) m = Math.max(m, mask[y * w + k])
      tmp[y * w + x] = m
    }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = 0
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r) && m < 255; k++) m = Math.max(m, tmp[k * w + x])
      out[y * w + x] = m
    }
  return out
}

/** Box blur (radius r, two passes ≈ a soft feather), 0..255. */
export function feather(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return mask
  let cur = mask
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      let acc = 0
      let n = 0
      for (let x = -r; x < w; x++) {
        if (x + r < w) {
          acc += cur[y * w + x + r]
          n++
        }
        if (x - r - 1 >= 0) {
          acc -= cur[y * w + x - r - 1]
          n--
        }
        if (x >= 0) tmp[y * w + x] = Math.round(acc / n)
      }
    }
    const out = new Uint8Array(w * h)
    for (let x = 0; x < w; x++) {
      let acc = 0
      let n = 0
      for (let y = -r; y < h; y++) {
        if (y + r < h) {
          acc += tmp[(y + r) * w + x]
          n++
        }
        if (y - r - 1 >= 0) {
          acc -= tmp[(y - r - 1) * w + x]
          n--
        }
        if (y >= 0) out[y * w + x] = Math.round(acc / n)
      }
    }
    cur = out
  }
  return cur
}

/** Resample one float plane: area average when shrinking, bilinear when enlarging. */
export function resizePlane(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh)
  const sx = sw / dw
  const sy = sh / dh
  if (sx > 1 || sy > 1) {
    for (let y = 0; y < dh; y++) {
      const fy0 = y * sy
      const fy1 = fy0 + sy
      for (let x = 0; x < dw; x++) {
        const fx0 = x * sx
        const fx1 = fx0 + sx
        let acc = 0
        let wsum = 0
        for (let yy = Math.floor(fy0); yy < Math.min(sh, Math.ceil(fy1)); yy++) {
          const wy = Math.min(fy1, yy + 1) - Math.max(fy0, yy)
          for (let xx = Math.floor(fx0); xx < Math.min(sw, Math.ceil(fx1)); xx++) {
            const wgt = wy * (Math.min(fx1, xx + 1) - Math.max(fx0, xx))
            acc += src[yy * sw + xx] * wgt
            wsum += wgt
          }
        }
        out[y * dw + x] = acc / (wsum || 1)
      }
    }
    return out
  }
  for (let y = 0; y < dh; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(sh - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < dw; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sx - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(sw - 1, x0 + 1)
      const wx = fx - x0
      out[y * dw + x] = (src[y0 * sw + x0] * (1 - wx) + src[y0 * sw + x1] * wx) * (1 - wy) + (src[y1 * sw + x0] * (1 - wx) + src[y1 * sw + x1] * wx) * wy
    }
  }
  return out
}

export interface InpaintPlan {
  /** Crop rectangle in picture pixels. */
  x: number
  y: number
  w: number
  h: number
  /** Widened mask (0/255) and blend weights (0..255) for the whole picture. */
  hard: Uint8Array
  soft: Uint8Array
}

/** Crop and blend masks for a brushed mask (null = nothing brushed). Reused for every frame of a video. */
export function planInpaint(mask: Uint8Array, w: number, h: number): InpaintPlan | null {
  const short = Math.min(w, h)
  const grow = Math.max(2, Math.round(short * 0.006))
  const hard = dilate(mask, w, h, grow)
  const b = maskBounds(hard, w, h)
  if (!b) return null
  const bw = b.x1 - b.x0
  const bh = b.y1 - b.y0
  // Context around the hole: about its own size on each side, at least a 256 px square.
  const side = Math.max(256, Math.round(Math.max(bw, bh) * 2.2))
  const cw = Math.min(w, Math.max(side, bw + 2 * grow))
  const ch = Math.min(h, Math.max(side, bh + 2 * grow))
  const cx = Math.min(w - cw, Math.max(0, Math.round((b.x0 + b.x1) / 2 - cw / 2)))
  const cy = Math.min(h - ch, Math.max(0, Math.round((b.y0 + b.y1) / 2 - ch / 2)))
  const soft = feather(dilate(hard, w, h, Math.max(1, Math.round(grow / 2))), w, h, Math.max(1, Math.round(grow / 2)))
  // Everything the network was asked to fill is fully replaced.
  for (let i = 0; i < soft.length; i++) if (hard[i]) soft[i] = 255
  return { x: cx, y: cy, w: cw, h: ch, hard, soft }
}

/** Fill the planned area of one RGBA picture (alpha kept). Returns a new buffer. */
export async function inpaintRgba(rgba: Uint8Array, w: number, h: number, plan: InpaintPlan, run: InpaintRunner): Promise<Uint8Array> {
  const S = LAMA_SIZE
  const { x: cx, y: cy, w: cw, h: ch } = plan
  const planes = [0, 1, 2].map(() => new Float32Array(cw * ch))
  const m = new Float32Array(cw * ch)
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const si = (cy + y) * w + cx + x
      for (let c = 0; c < 3; c++) planes[c][y * cw + x] = rgba[si * 4 + c] / 255
      m[y * cw + x] = plan.hard[si] ? 1 : 0
    }
  const image = new Float32Array(3 * S * S)
  planes.forEach((p, c) => image.set(resizePlane(p, cw, ch, S, S), c * S * S))
  const mask = resizePlane(m, cw, ch, S, S)
  for (let i = 0; i < mask.length; i++) mask[i] = mask[i] > 0.01 ? 1 : 0
  // LaMa expects the hole blanked out in the picture it gets.
  for (let i = 0; i < S * S; i++) if (mask[i]) image[i] = image[S * S + i] = image[2 * S * S + i] = 0
  const res = await run(image, mask)
  if (res.length < 3 * S * S) throw new Error('The inpainting model returned a picture of the wrong size')
  const back = [0, 1, 2].map((c) => resizePlane(res.subarray(c * S * S, (c + 1) * S * S), S, S, cw, ch))
  const out = new Uint8Array(rgba)
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const si = (cy + y) * w + cx + x
      const a = plan.soft[si] / 255
      if (!a) continue
      for (let c = 0; c < 3; c++) {
        const v = back[c][y * cw + x]
        out[si * 4 + c] = Math.round(Math.min(255, Math.max(0, rgba[si * 4 + c] * (1 - a) + v * a)))
      }
    }
  return out
}

/**
 * Video: inside the blend area, mix this frame's fill with the previous
 * output where they differ by less than `limit` (temporal noise of the
 * network), keeping real changes. `k` = weight of the previous frame.
 */
export function steadyFill(cur: Uint8Array, prev: Uint8Array | null, soft: Uint8Array, k = 0.6, limit = 28): Uint8Array {
  if (!prev) return cur
  for (let i = 0; i < soft.length; i++) {
    if (!soft[i]) continue
    const j = i * 4
    if (Math.abs(cur[j] - prev[j]) < limit && Math.abs(cur[j + 1] - prev[j + 1]) < limit && Math.abs(cur[j + 2] - prev[j + 2]) < limit) {
      const a = k * (soft[i] / 255)
      for (let c = 0; c < 3; c++) cur[j + c] = Math.round(cur[j + c] * (1 - a) + prev[j + c] * a)
    }
  }
  return cur
}
