/**
 * Colour analysis for Auto adjust (CO-012 / AI-025) and Colour match (CO-013).
 *
 * Both features measure sampled frame pixels and SOLVE for ordinary Adjust
 * slider values: the solver runs the real CPU twin of the pixel pass
 * (`adjustPixel`, then the clip's own grade / LUTs through `post`) over a
 * subsample of the pixels, so what it predicts is what preview and export
 * render. No model, no network: histogram percentiles, gray-world channel
 * means and Lab mean / standard deviation (Reinhard-style statistics
 * transfer), minimised with Nelder–Mead.
 */
import type { ColorAdjustments } from '../model/types'
import { adjustPixel, adjustValues, type AdjustValues } from './adjust'

/** Packed RGB triples, 0..1. */
export type PixelSet = Float32Array

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * Subsample straight RGBA bytes (ImageData layout) into a PixelSet of at most
 * `max` pixels on a regular grid. Mostly transparent pixels are skipped.
 */
export function samplePixels(rgba: ArrayLike<number>, w: number, h: number, max = 4096): PixelSet {
  const n = w * h
  const step = Math.max(1, Math.sqrt(n / max))
  const out: number[] = []
  for (let fy = step / 2; fy < h; fy += step)
    for (let fx = step / 2; fx < w; fx += step) {
      const i = (Math.floor(fy) * w + Math.floor(fx)) * 4
      if (rgba[i + 3] < 128) continue
      out.push(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255)
    }
  return Float32Array.from(out)
}

/** Concatenate pixel sets (several sampled frames). */
export function joinPixels(sets: PixelSet[]): PixelSet {
  const out = new Float32Array(sets.reduce((s, p) => s + p.length, 0))
  let o = 0
  for (const s of sets) {
    out.set(s, o)
    o += s.length
  }
  return out
}

// ---------------------------------------------------------------------------
// sRGB -> CIE Lab (D65)
// ---------------------------------------------------------------------------

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const fLab = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)

/** sRGB (0..1, display-encoded) to CIE L*a*b* (D65 white). Writes [L, a, b] into `out`. */
export function rgbToLab(r: number, g: number, b: number, out: number[] | Float32Array = [0, 0, 0]): number[] | Float32Array {
  const R = lin(clamp01(r))
  const G = lin(clamp01(g))
  const B = lin(clamp01(b))
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883
  const fx = fLab(x)
  const fy = fLab(y)
  const fz = fLab(z)
  out[0] = 116 * fy - 16
  out[1] = 500 * (fx - fy)
  out[2] = 200 * (fy - fz)
  return out
}

export interface LabStats {
  mean: [number, number, number]
  std: [number, number, number]
}

export function labStats(px: PixelSet): LabStats {
  const n = px.length / 3
  const s = [0, 0, 0]
  const s2 = [0, 0, 0]
  const o = [0, 0, 0]
  for (let i = 0; i < px.length; i += 3) {
    rgbToLab(px[i], px[i + 1], px[i + 2], o)
    for (let c = 0; c < 3; c++) {
      s[c] += o[c]
      s2[c] += o[c] * o[c]
    }
  }
  const mean = s.map((v) => v / Math.max(1, n)) as [number, number, number]
  const std = s2.map((v, c) => Math.sqrt(Math.max(0, v / Math.max(1, n) - mean[c] * mean[c]))) as [number, number, number]
  return { mean, std }
}

export interface ToneStats {
  meanLuma: number
  /** 0.5th and 99.5th luma percentiles. */
  low: number
  high: number
  /** Channel means (gray-world). */
  meanRgb: [number, number, number]
  /** Mean HSV saturation. */
  meanSat: number
}

export function toneStats(px: PixelSet): ToneStats {
  const n = px.length / 3
  const hist = new Uint32Array(256)
  let sy = 0
  let sr = 0
  let sg = 0
  let sb = 0
  let ss = 0
  for (let i = 0; i < px.length; i += 3) {
    const r = clamp01(px[i])
    const g = clamp01(px[i + 1])
    const b = clamp01(px[i + 2])
    const y = luma(r, g, b)
    sy += y
    sr += r
    sg += g
    sb += b
    const mx = Math.max(r, g, b)
    ss += mx > 0 ? (mx - Math.min(r, g, b)) / mx : 0
    hist[Math.min(255, Math.round(y * 255))]++
  }
  const pct = (q: number) => {
    const want = q * n
    let acc = 0
    for (let i = 0; i < 256; i++) {
      acc += hist[i]
      if (acc >= want) return i / 255
    }
    return 1
  }
  const k = 1 / Math.max(1, n)
  return { meanLuma: sy * k, low: pct(0.005), high: pct(0.995), meanRgb: [sr * k, sg * k, sb * k], meanSat: ss * k }
}

// ---------------------------------------------------------------------------
// Model of the pixel pass and the solver
// ---------------------------------------------------------------------------

/** Steps after the adjustments (the clip's grade, LUT and filter), in place on a 0..1 pixel. */
export type PostPixel = (px: number[]) => void

/** Render `px` through the adjustments (+ `post`), clamped like the final write. */
export function applyModel(px: PixelSet, a: AdjustValues, post?: PostPixel | null): PixelSet {
  const out = new Float32Array(px.length)
  const expo = Math.pow(2, a.exposure * 2)
  const p = [0, 0, 0]
  for (let i = 0; i < px.length; i += 3) {
    p[0] = px[i]
    p[1] = px[i + 1]
    p[2] = px[i + 2]
    adjustPixel(a, p, expo)
    p[0] = clamp01(p[0])
    p[1] = clamp01(p[1])
    p[2] = clamp01(p[2])
    if (post) post(p)
    out[i] = clamp01(p[0])
    out[i + 1] = clamp01(p[1])
    out[i + 2] = clamp01(p[2])
  }
  return out
}

/** Nelder–Mead minimisation (small dimensions). */
export function minimize(f: (x: number[]) => number, x0: number[], step = 0.2, maxIter = 400, tol = 1e-9): number[] {
  const n = x0.length
  let pts: number[][] = [x0.slice()]
  for (let i = 0; i < n; i++) {
    const p = x0.slice()
    p[i] += step
    pts.push(p)
  }
  let vals = pts.map(f)
  for (let it = 0; it < maxIter; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b])
    pts = order.map((i) => pts[i])
    vals = order.map((i) => vals[i])
    if (Math.abs(vals[n] - vals[0]) < tol) break
    const c = new Array(n).fill(0)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += pts[i][j] / n
    const at = (t: number) => c.map((v, j) => v + t * (pts[n][j] - v))
    const xr = at(-1)
    const fr = f(xr)
    if (fr < vals[0]) {
      const xe = at(-2)
      const fe = f(xe)
      if (fe < fr) {
        pts[n] = xe
        vals[n] = fe
      } else {
        pts[n] = xr
        vals[n] = fr
      }
    } else if (fr < vals[n - 1]) {
      pts[n] = xr
      vals[n] = fr
    } else {
      const xc = fr < vals[n] ? at(-0.5) : at(0.5)
      const fc = f(xc)
      if (fc < Math.min(fr, vals[n])) {
        pts[n] = xc
        vals[n] = fc
      } else {
        for (let i = 1; i <= n; i++) {
          pts[i] = pts[i].map((v, j) => pts[0][j] + 0.5 * (v - pts[0][j]))
          vals[i] = f(pts[i])
        }
      }
    }
  }
  let best = 0
  for (let i = 1; i <= n; i++) if (vals[i] < vals[best]) best = i
  return pts[best]
}

type AdjKey = keyof AdjustValues

/** Slider range of each solved key (the Adjust panel's). */
const RANGE: Partial<Record<AdjKey, [number, number]>> = {
  exposure: [-1, 1],
  brightness: [-1, 1],
  contrast: [-0.6, 0.8],
  saturation: [-1, 1],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1]
}

function withParams(base: AdjustValues, keys: AdjKey[], x: number[]): AdjustValues {
  const a = { ...base }
  keys.forEach((k, i) => {
    const [lo, hi] = RANGE[k] ?? [-1, 1]
    a[k] = Math.min(hi, Math.max(lo, x[i]))
  })
  return a
}

/** Values rounded to the panel's 1% steps. */
function rounded(a: Partial<AdjustValues>): Partial<AdjustValues> {
  const o: Partial<AdjustValues> = {}
  for (const [k, v] of Object.entries(a)) o[k as AdjKey] = Math.round((v as number) * 100) / 100
  return o
}

/**
 * White-balance weights ("grey pixels" gray-world): pixels that are nearly
 * neutral in the source (HSV saturation under 0.35, not black or clipped)
 * carry the colour cast; strongly coloured objects are left out so they do not
 * pull the balance. Falls back to every pixel when (weighted) fewer than 0.5 % qualify.
 */
export function neutralWeights(px: PixelSet): Float32Array {
  const n = px.length / 3
  const w = new Float32Array(n)
  let total = 0
  for (let i = 0; i < n; i++) {
    const r = clamp01(px[i * 3])
    const g = clamp01(px[i * 3 + 1])
    const b = clamp01(px[i * 3 + 2])
    const mx = Math.max(r, g, b)
    if (mx < 0.03 || Math.min(r, g, b) > 0.98) continue
    const sat = (mx - Math.min(r, g, b)) / mx
    const v = sat < 0.35 ? 1 - sat / 0.35 : 0
    w[i] = v
    total += v
  }
  if (total < n * 0.005) w.fill(1)
  return w
}

function weightedMeans(px: PixelSet, w: Float32Array): [number, number, number] {
  let sr = 0
  let sg = 0
  let sb = 0
  let sw = 0
  for (let i = 0; i < w.length; i++) {
    const k = w[i]
    if (!k) continue
    sr += px[i * 3] * k
    sg += px[i * 3 + 1] * k
    sb += px[i * 3 + 2] * k
    sw += k
  }
  return sw > 0 ? [sr / sw, sg / sw, sb / sw] : [0, 0, 0]
}

/** Keys Auto adjust writes. */
export const AUTO_ADJUST_KEYS = ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows'] as const
/** Keys Colour match writes. */
export const MATCH_KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'temperature', 'tint'] as const

/** Targets of Auto adjust. */
export const AUTO_TARGET = { meanLuma: 0.45, low: 0.03, high: 0.97, meanSat: 0.12 }

/**
 * Auto adjust: from a clip's source pixels (no adjustments applied), solve
 * exposure, contrast, white balance (temperature / tint: equal channel means
 * of the near-neutral pixels, see `neutralWeights`), highlights and shadows so mean luma lands near 0.45 and the
 * 0.5 / 99.5 % luma percentiles spread toward 0.03 / 0.97; then a little
 * saturation for washed-out footage. Other adjustments (`base`) are kept and
 * modelled. Returns only the Auto keys.
 */
export function solveAutoAdjust(src: PixelSet, base: Partial<ColorAdjustments> | null = null, post?: PostPixel | null): Partial<AdjustValues> {
  const b0 = adjustValues(base)
  for (const k of AUTO_ADJUST_KEYS) b0[k] = 0
  if (src.length < 3) return Object.fromEntries(AUTO_ADJUST_KEYS.map((k) => [k, 0]))
  const solveKeys: AdjKey[] = ['exposure', 'contrast', 'temperature', 'tint', 'highlights', 'shadows']
  const wb = neutralWeights(src)
  const f = (x: number[]) => {
    const a = withParams(b0, solveKeys, x)
    const out = applyModel(src, a, post)
    const s = toneStats(out)
    const [r, g, b] = weightedMeans(out, wb)
    let e = 8 * (s.meanLuma - AUTO_TARGET.meanLuma) ** 2 + (s.low - AUTO_TARGET.low) ** 2 + (s.high - AUTO_TARGET.high) ** 2
    e += 6 * ((r - g) ** 2 + (b - g) ** 2)
    // Prefer small slider values (and out-of-range is never better).
    for (let i = 0; i < x.length; i++) e += 0.002 * x[i] * x[i] * (i >= 4 ? 4 : 1)
    return e
  }
  // Start from a closed-form exposure guess so the simplex begins near the answer.
  const st = toneStats(applyModel(src, b0, post))
  const exp0 = st.meanLuma > 0.005 ? Math.max(-1, Math.min(1, Math.log2(AUTO_TARGET.meanLuma / st.meanLuma) / 2)) : 1
  let x = minimize(f, [exp0, 0, 0, 0, 0, 0], 0.15, 500)
  x = minimize(f, x, 0.05, 300)
  const out = withParams(b0, solveKeys, x)
  const after = toneStats(applyModel(src, out, post))
  // Washed-out footage gets up to +25 % saturation.
  out.saturation = after.meanSat < AUTO_TARGET.meanSat ? Math.min(0.25, (AUTO_TARGET.meanSat - after.meanSat) * 2.5) : 0
  return rounded(Object.fromEntries(AUTO_ADJUST_KEYS.map((k) => [k, out[k]])))
}

/**
 * Colour match: solve exposure, brightness, contrast, saturation, temperature
 * and tint so the clip's Lab mean and standard deviation per channel match
 * the reference's (Reinhard transfer, expressed as editable sliders).
 * `base` = the clip's current adjustments (the non-solved ones are kept).
 */
export function solveColorMatch(src: PixelSet, ref: LabStats, base: Partial<ColorAdjustments> | null = null, post?: PostPixel | null): Partial<AdjustValues> {
  const b0 = adjustValues(base)
  for (const k of MATCH_KEYS) b0[k] = 0
  if (src.length < 3) return Object.fromEntries(MATCH_KEYS.map((k) => [k, 0]))
  const keys: AdjKey[] = [...MATCH_KEYS]
  const f = (x: number[]) => {
    const s = labStats(applyModel(src, withParams(b0, keys, x), post))
    let e = 0
    for (let c = 0; c < 3; c++) e += (s.mean[c] - ref.mean[c]) ** 2 + 0.35 * (s.std[c] - ref.std[c]) ** 2
    for (const v of x) e += 0.5 * v * v
    return e
  }
  let x = minimize(f, keys.map(() => 0), 0.2, 600)
  x = minimize(f, x, 0.05, 400)
  x = minimize(f, x, 0.02, 300)
  const out = withParams(b0, keys, x)
  return rounded(Object.fromEntries(MATCH_KEYS.map((k) => [k, out[k]])))
}

/** Scale solved values by `strength` (0..1): 0 = neutral (0), 1 = as solved. */
export function scaleSolved(solved: Partial<AdjustValues>, strength: number): Partial<AdjustValues> {
  const s = Math.min(1, Math.max(0, strength))
  const o: Partial<AdjustValues> = {}
  for (const [k, v] of Object.entries(solved)) o[k as AdjKey] = Math.round((v as number) * s * 100) / 100
  return o
}
