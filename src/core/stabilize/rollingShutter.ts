/**
 * Rolling-shutter correction ("jello" wobble and skew on fast phone pans).
 *
 * A phone's CMOS sensor reads its rows one after another, top to bottom,
 * over the readout time R (a fraction of the frame interval). Row y of frame
 * i (y from 0 at the top to 1 at the bottom) is therefore captured at time
 * i + (y − ½)·R, so while the camera moves each row sees the scene from a
 * slightly different camera position: a pan leans vertical lines, a tilt
 * squashes the picture, and shake makes it wobble like jelly.
 *
 * The camera path P(t) (summed frame-to-frame motion, core/stabilize/motion.ts,
 * measured about the frame centre, i.e. at the middle row's time) tells where
 * the camera was at any instant. Moving row y by D(y) = P(i) − P(i + (y − ½)·R)
 * shows every row as if it had been captured with the middle row.
 *
 * R is measured from the footage when possible: between two frames, rows
 * move by P(i + δ) − P(i − 1 + δ), so the bottom row moves more than the
 * top row by R·(P′(i) − P′(i − 1)), the camera's acceleration times R. The
 * motion estimator reports that difference (the "shear" a rigid fit can't
 * explain); a robust regression of shear on acceleration gives R. Shaky
 * handheld footage (exactly what wobbles) has plenty of acceleration to
 * measure; smooth footage falls back to a typical phone readout.
 *
 * Pure functions: preview and export get the same numbers.
 */
import type { RollingShutter, StabilizeAnalysis, Stabilization } from '../model/types'
import { decodeFloats, encodeFloats } from './floats'
import type { FrameMotion } from './motion'

/** Readout time used when the footage doesn't show enough shake to measure it (typical phone, ms). */
export const TYPICAL_READOUT_MS = 10
/** Upper limit of the manual setting / a measured value (ms). */
export const MAX_READOUT_MS = 40

export function encodeShear(motion: FrameMotion[]): string {
  const f = new Float32Array(motion.length * 2)
  motion.forEach((m, i) => {
    f[i * 2] = m.shx ?? 0
    f[i * 2 + 1] = m.shy ?? 0
  })
  return encodeFloats(f)
}

export function decodeShear(a: StabilizeAnalysis): Float32Array | null {
  return a.shear ? decodeFloats(a.shear, a.frames * 2) : null
}

export interface ReadoutEstimate {
  /** Readout as a fraction of the analysis frame interval. */
  frames: number
  ms: number
  /** True when measured from the footage, false when the typical value is used. */
  measured: boolean
  /** Frame pairs used for the measurement. */
  samples: number
}

function typical(fps: number, samples = 0): ReadoutEstimate {
  return { frames: (TYPICAL_READOUT_MS / 1000) * fps, ms: TYPICAL_READOUT_MS, measured: false, samples }
}

/**
 * Readout time from an analysis' shear (see the top of this file). Null when
 * the analysis predates rolling-shutter measurement.
 */
export function estimateReadout(a: StabilizeAnalysis, motion: Float32Array, shear = decodeShear(a)): ReadoutEstimate | null {
  if (!shear) return null
  const n = a.frames
  const failed = (i: number) => motion[i * 4] === 0 && motion[i * 4 + 1] === 0 && motion[i * 4 + 2] === 0 && motion[i * 4 + 3] === 0
  // Per frame pair i (frames i−1 → i) and axis: the shear is R·(v(i) − v(i−1)) with v the velocity at
  // the frames' middle rows, and the frame shifts are d_i = ∫ v over (i−1, i]. In frequency terms the shear
  // is exactly R × the band-limited derivative of the d sequence, so regress it on a 6th-order derivative
  // of d (accurate to ~1% up to 1.3 rad/frame, i.e. 6 Hz hand tremor at 30 fps; a plain central
  // difference would read 35% low there and R that much too high). Both then go through the same
  // low-pass ([1 4 6 4 1] / 16) so vibration too fast for any differentiator doesn't count.
  const ok = new Uint8Array(n)
  for (let i = 1; i < n; i++) ok[i] = failed(i) ? 0 : 1
  const DIFF = [-1 / 60, 3 / 20, -3 / 4, 0, 3 / 4, -3 / 20, 1 / 60]
  const derivAt = (i: number, c: number) => {
    let s = 0
    for (let k = -3; k <= 3; k++) s += DIFF[k + 3] * motion[(i + k) * 4 + c]
    return s
  }
  const TAPS = [1, 4, 6, 4, 1]
  const acc: number[] = []
  const sh: number[] = []
  for (let i = 6; i < n - 5; i++) {
    let all = true
    for (let k = -5; k <= 5 && all; k++) all = ok[i + k] === 1
    if (!all) continue
    for (let c = 0; c < 2; c++) {
      let fa = 0
      let fs = 0
      for (let k = -2; k <= 2; k++) {
        fa += TAPS[k + 2] * derivAt(i + k, c)
        fs += TAPS[k + 2] * shear[(i + k) * 2 + c]
      }
      acc.push(fa / 16)
      sh.push(fs / 16)
    }
  }
  let use = acc.map((_, k) => k)
  let R = 0
  for (let round = 0; round < 3; round++) {
    let num = 0
    let den = 0
    for (const k of use) {
      num += sh[k] * acc[k]
      den += acc[k] * acc[k]
    }
    if (den <= 0) return typical(a.fps, 0)
    R = num / den
    // Drop outliers (a player crossing, a missed block) and refit.
    const res = use.map((k) => Math.abs(sh[k] - R * acc[k])).sort((x, y) => x - y)
    const mad = res[Math.floor(res.length / 2)] ?? 0
    const lim = Math.max(0.15, 3 * 1.4826 * mad)
    use = use.filter((k) => Math.abs(sh[k] - R * acc[k]) <= lim)
  }
  let den = 0
  let ss = 0
  for (const k of use) {
    den += acc[k] * acc[k]
    ss += (sh[k] - R * acc[k]) ** 2
  }
  const se = use.length > 2 && den > 0 ? Math.sqrt(ss / (use.length - 1) / den) : Infinity
  const samples = use.length >> 1
  // Need some acceleration to measure against and a tight estimate (±0.08 frame). A confident ~0
  // counts as measured: phones that already straighten rows in camera (iPhone video stabilization
  // does) read as no rolling shutter, and correcting them with a typical value would add skew.
  if (den < 20 || se > 0.08 || R < -0.1 || R > 1.2) return typical(a.fps, samples)
  const ms = Math.max(0, Math.min(MAX_READOUT_MS, (R / a.fps) * 1000))
  return { frames: (ms / 1000) * a.fps, ms, measured: true, samples }
}

const estimateMemo = new WeakMap<StabilizeAnalysis, ReadoutEstimate | null>()

/** Memoized estimateReadout (analyses are immutable). */
export function readoutEstimateFor(a: StabilizeAnalysis): ReadoutEstimate | null {
  if (estimateMemo.has(a)) return estimateMemo.get(a)!
  const m = decodeFloats(a.motion, a.frames * 4)
  const e = estimateReadout(a, m)
  estimateMemo.set(a, e)
  return e
}

/** The clip's rolling-shutter setting ('auto' when unset). */
export function rollingShutterSetting(st: Stabilization | null | undefined): RollingShutter {
  return st?.rollingShutter ?? 'auto'
}

/**
 * Readout (fraction of the analysis frame interval) the correction uses; 0 =
 * no correction. 'auto' needs an analysis that measured shear: older analyses
 * aren't corrected until analyzed again.
 */
export function readoutFrames(st: Stabilization | null | undefined): number {
  const a = st?.analysis
  if (!a || !st || st.level === 'off') return 0
  const s = rollingShutterSetting(st)
  if (s === 'off') return 0
  if (typeof s === 'number') return Math.max(0, Math.min(MAX_READOUT_MS, s) / 1000) * a.fps
  return readoutEstimateFor(a)?.frames ?? 0
}

/** Row movement at evenly spaced knots, top row (index 0) to bottom row (last). */
export interface RowWarp {
  /** Shift of the row (fractions of the source width/height in a layer; px of the analysis frame from rowWarp). */
  x: number[]
  y: number[]
  /** Rotation of the row about the frame centre, radians (clockwise). */
  a: number[]
}

/** Camera path plus its velocity at every frame, for evaluating the path inside a frame interval. */
export interface ShutterModel {
  /** Readout, fraction of the analysis frame interval. */
  readout: number
  /** Path [x, y, a] per frame (px, px, rad). */
  path: Float64Array[]
  /** Velocity [x, y, a] per frame (per frame interval) at the frame's middle row. */
  vel: Float64Array[]
}

/** Gaussian smoothing with clamped ends. */
function smooth(v: Float64Array, sigma: number): Float64Array {
  const n = v.length
  const r = Math.ceil(sigma * 3)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    let w = 0
    for (let k = -r; k <= r; k++) {
      const g = Math.exp(-(k * k) / (2 * sigma * sigma))
      s += g * v[Math.max(0, Math.min(n - 1, i + k))]
      w += g
    }
    out[i] = s / w
  }
  return out
}

/**
 * Velocities at the frames. The frame shifts alone only give a blurred
 * velocity (their central difference reads hand tremor at 6 Hz / 30 fps about
 * a quarter low, and misses faster vibration entirely), but the measured
 * shear is R × the change of velocity between frames: summed up it gives the
 * fast part exactly, though it drifts. So the slow part comes from the frame
 * shifts and the fast part from the summed shear (a complementary filter,
 * like gyro + accelerometer fusion).
 */
export function shutterModel(path: Float64Array[], readout: number, shear: Float32Array | null): ShutterModel {
  const n = path[0].length
  const vel: Float64Array[] = []
  for (let c = 0; c < 3; c++) {
    const p = path[c]
    const t = new Float64Array(n)
    for (let i = 0; i < n; i++) t[i] = n < 2 ? 0 : i === 0 ? p[1] - p[0] : i === n - 1 ? p[n - 1] - p[n - 2] : (p[i + 1] - p[i - 1]) / 2
    if (c < 2 && shear && readout > 0.02) {
      const sum = new Float64Array(n)
      for (let i = 1; i < n; i++) sum[i] = sum[i - 1] + shear[i * 2 + c] / readout
      const lowT = smooth(t, FUSION_SIGMA)
      const lowS = smooth(sum, FUSION_SIGMA)
      for (let i = 0; i < n; i++) t[i] = lowT[i] + sum[i] - lowS[i]
    }
    vel.push(t)
  }
  return { readout, path: path.slice(0, 3), vel }
}

/** Frames over which the frame shifts are trusted for velocity (faster changes come from the shear). */
const FUSION_SIGMA = 1.5

/** Cubic Hermite value of path channel c at continuous frame position t (linear beyond the ends). */
export function pathAt(m: ShutterModel, c: number, t: number): number {
  const p = m.path[c]
  const v = m.vel[c]
  const n = p.length
  if (n === 1) return p[0]
  if (t <= 0) return p[0] + t * v[0]
  if (t >= n - 1) return p[n - 1] + (t - (n - 1)) * v[n - 1]
  const i = Math.floor(t)
  const u = t - i
  const u2 = u * u
  const u3 = u2 * u
  return (2 * u3 - 3 * u2 + 1) * p[i] + (u3 - 2 * u2 + u) * v[i] + (-2 * u3 + 3 * u2) * p[i + 1] + (u3 - u2) * v[i + 1]
}

/** Rolling-shutter row movement of frame position f (analysis frames), in analysis px / rad. */
export function rowWarp(m: ShutterModel, f: number, knots: number): RowWarp {
  const out: RowWarp = { x: [], y: [], a: [] }
  const at = [pathAt(m, 0, f), pathAt(m, 1, f), pathAt(m, 2, f)]
  for (let k = 0; k < knots; k++) {
    const yn = knots > 1 ? k / (knots - 1) : 0.5
    const t = f + (yn - 0.5) * m.readout
    out.x.push(at[0] - pathAt(m, 0, t))
    out.y.push(at[1] - pathAt(m, 1, t))
    out.a.push(at[2] - pathAt(m, 2, t))
  }
  return out
}

/** Linear interpolation of a knot array at row yn ∈ [0, 1]. */
export function knotAt(k: number[], yn: number): number {
  const n = k.length
  if (n === 1) return k[0]
  const f = Math.max(0, Math.min(n - 1, yn * (n - 1)))
  const i = Math.min(n - 2, Math.floor(f))
  const u = f - i
  return k[i] * (1 - u) + k[i + 1] * u
}
