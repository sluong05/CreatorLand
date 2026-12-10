/**
 * "3D photo" (PH-024): a still becomes a short video in which nearer things
 * move more than farther ones, from a depth map (Depth Anything V2 Small).
 *
 * Model: a source pixel q with depth d(q) (0 far … 1 near) lands at
 *   p = c + (q − c) · s(q) + t(q),  s(q) = Z · (1 + zoom · (0.3 + 0.7·d)),  t(q) = shift · (d − 0.5) · W
 * (Z = a fixed overscan so the edges never show). Each output pixel is
 * inverted with a few fixed-point steps (q ← c + (p − t(q) − c) / s(q)) and
 * sampled bilinearly. Near pixels win where layers overlap because the
 * iteration settles on the pixel that maps there. Pure maths, no Electron.
 */
import type { Photo3dMotion } from '../../shared/ai'

export const DEPTH_SIZE = 518
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
/** Overscan so shifted / zoomed layers never reveal the frame edge. */
const OVERSCAN = 1.06

/** RGBA → planar float input of Depth Anything (518², ImageNet normalisation). */
export function depthInput(rgba: Uint8Array, w: number, h: number): Float32Array {
  const S = DEPTH_SIZE
  const out = new Float32Array(3 * S * S)
  for (let y = 0; y < S; y++) {
    const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / S - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(h - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < S; x++) {
      const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / S - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(w - 1, x0 + 1)
      const wx = fx - x0
      for (let c = 0; c < 3; c++) {
        const v = (rgba[(y0 * w + x0) * 4 + c] * (1 - wx) + rgba[(y0 * w + x1) * 4 + c] * wx) * (1 - wy) + (rgba[(y1 * w + x0) * 4 + c] * (1 - wx) + rgba[(y1 * w + x1) * 4 + c] * wx) * wy
        out[c * S * S + y * S + x] = (v / 255 - MEAN[c]) / STD[c]
      }
    }
  }
  return out
}

/**
 * Network output (relative inverse depth, any range, size²) → w × h depth
 * 0 (far) … 1 (near), lightly smoothed so layer edges don't tear.
 */
export function depthMap(pred: Float32Array, size: number, w: number, h: number): Float32Array {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < size * size; i++) {
    if (pred[i] < lo) lo = pred[i]
    if (pred[i] > hi) hi = pred[i]
  }
  const range = hi - lo > 1e-6 ? hi - lo : 1
  // 3×3 box blur at network resolution.
  const sm = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let a = 0
      let n = 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy
          const xx = x + dx
          if (yy < 0 || xx < 0 || yy >= size || xx >= size) continue
          a += pred[yy * size + xx]
          n++
        }
      sm[y * size + x] = (a / n - lo) / range
    }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const fy = Math.min(size - 1, Math.max(0, ((y + 0.5) * size) / h - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(size - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.min(size - 1, Math.max(0, ((x + 0.5) * size) / w - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(size - 1, x0 + 1)
      const wx = fx - x0
      out[y * w + x] = (sm[y0 * size + x0] * (1 - wx) + sm[y0 * size + x1] * wx) * (1 - wy) + (sm[y1 * size + x0] * (1 - wx) + sm[y1 * size + x1] * wx) * wy
    }
  }
  return out
}

export interface Camera {
  /** Horizontal / vertical layer shift as a fraction of the width (near minus far). */
  dx: number
  dy: number
  /** Extra zoom of the nearest layer (0 = none). */
  zoom: number
}

const ease = (t: number) => t * t * (3 - 2 * t)

/** Camera at time t ∈ [0, 1] of a motion preset (amount scales it). */
export function cameraAt(motion: Photo3dMotion, t: number, amount = 1): Camera {
  const a = Math.min(2, Math.max(0.25, amount))
  const e = ease(Math.min(1, Math.max(0, t)))
  switch (motion) {
    case 'push-in':
      return { dx: 0, dy: -0.01 * a * e, zoom: 0.14 * a * e }
    case 'sweep':
      return { dx: 0.05 * a * (e - 0.5), dy: 0, zoom: 0.04 * a }
    case 'orbit':
      return { dx: 0.035 * a * Math.cos(2 * Math.PI * t), dy: 0.02 * a * Math.sin(2 * Math.PI * t), zoom: 0.04 * a }
  }
}

/** One output frame (RGBA, w × h) of the source photo seen from `cam`. */
export function parallaxFrame(src: Uint8Array, depth: Float32Array, w: number, h: number, cam: Camera): Uint8Array {
  const out = new Uint8Array(w * h * 4)
  const cx = w / 2
  const cy = h / 2
  const depthAt = (x: number, y: number) => depth[Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))]
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      // Fixed-point inversion of the forward mapping.
      let qx = cx + (px + 0.5 - cx) / OVERSCAN
      let qy = cy + (py + 0.5 - cy) / OVERSCAN
      for (let k = 0; k < 5; k++) {
        const d = depthAt(qx - 0.5, qy - 0.5)
        const s = OVERSCAN * (1 + cam.zoom * (0.3 + 0.7 * d))
        qx = cx + (px + 0.5 - cam.dx * (d - 0.5) * w - cx) / s
        qy = cy + (py + 0.5 - cam.dy * (d - 0.5) * w - cy) / s
      }
      const fx = Math.min(w - 1, Math.max(0, qx - 0.5))
      const fy = Math.min(h - 1, Math.max(0, qy - 0.5))
      const x0 = Math.floor(fx)
      const y0 = Math.floor(fy)
      const x1 = Math.min(w - 1, x0 + 1)
      const y1 = Math.min(h - 1, y0 + 1)
      const wx = fx - x0
      const wy = fy - y0
      const o = (py * w + px) * 4
      for (let c = 0; c < 4; c++)
        out[o + c] = Math.round((src[(y0 * w + x0) * 4 + c] * (1 - wx) + src[(y0 * w + x1) * 4 + c] * wx) * (1 - wy) + (src[(y1 * w + x0) * 4 + c] * (1 - wx) + src[(y1 * w + x1) * 4 + c] * wx) * wy)
    }
  }
  return out
}
