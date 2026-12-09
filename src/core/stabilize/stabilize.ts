/**
 * Video stabilization from analysed camera motion (core/stabilize/motion.ts).
 *
 * The content's path through the frames (summed frame-to-frame motion) is
 * smoothed with a Gaussian (ends point-reflected) whose width depends on the strength level; each
 * frame is then moved by (smoothed − actual), and the whole clip is zoomed in
 * just enough (capped per level) that the moved frame never shows its edges.
 * Frames that would need more than the cap get a proportionally smaller
 * correction. Pure functions: preview and export get the same numbers from
 * core/composition/resolve.ts.
 */
import type { StabilizeAnalysis, StabilizeLevel, Stabilization } from '../model/types'
import type { Micros } from '../model/time'
import type { FrameMotion } from './motion'
import { decodeFloats, encodeFloats } from './floats'
import { decodeShear, readoutFrames, rowWarp, shutterModel, type RowWarp, type ShutterModel } from './rollingShutter'

export interface LevelSpec {
  label: string
  /** Gaussian sigma of the camera-path smoothing, seconds. */
  sigmaSec: number
  /** Largest zoom used to hide the moving edges. */
  maxZoom: number
}

export const STABILIZE_LEVELS: Record<Exclude<StabilizeLevel, 'off'>, LevelSpec> = {
  minimal: { label: 'Minimal crop', sigmaSec: 0.25, maxZoom: 1.08 },
  recommended: { label: 'Recommended', sigmaSec: 0.8, maxZoom: 1.15 },
  max: { label: 'Most stable', sigmaSec: 2.5, maxZoom: 1.3 }
}

/**
 * Content transform applied inside a layer's box (see compositor): the picture
 * is shifted by (x, y), then rotated and zoomed about the box centre.
 */
export interface StabilizeTransform {
  /** Shift as a fraction of the (uncropped) source width/height, before the zoom. */
  x: number
  y: number
  /** Degrees clockwise. */
  rotation: number
  /** Zoom about the box centre (≥ 1 covers the box). */
  scale: number
  /**
   * Rolling-shutter correction, applied to the picture before everything
   * else: source rows are moved/rotated by amounts interpolated between
   * evenly spaced knots from the top row (0) to the bottom row (1).
   */
  rows?: RowWarp
}

export function encodeMotion(motion: FrameMotion[]): string {
  const f = new Float32Array(motion.length * 4)
  motion.forEach((m, i) => {
    f[i * 4] = m.dx
    f[i * 4 + 1] = m.dy
    f[i * 4 + 2] = m.da
    f[i * 4 + 3] = m.ds
  })
  return encodeFloats(f)
}

export function decodeMotion(s: string, frames: number): Float32Array {
  return decodeFloats(s, frames * 4)
}

// ---------------------------------------------------------------------------
// Smoothing and correction
// ---------------------------------------------------------------------------

/** Value at index `at` of the least-squares line through v[from..to]. */
function lineAt(v: Float64Array, from: number, to: number, at: number): number {
  const n = to - from + 1
  if (n < 2) return v[from]
  let sx = 0, sy = 0, sxx = 0, sxy = 0
  for (let i = from; i <= to; i++) {
    sx += i
    sy += v[i]
    sxx += i * i
    sxy += i * v[i]
  }
  const den = n * sxx - sx * sx
  const b = den ? (n * sxy - sx * sy) / den : 0
  return (sy - b * sx) / n + b * at
}

/**
 * Gaussian smoothing. Beyond the ends the signal is point-reflected about a
 * line fitted to the samples near that end (v[−k] = 2·L(0) − v[k]), so a pan
 * running into the clip's edge stays a pan instead of being flattened, and
 * the shake of the very first/last frame doesn't leak into the result.
 */
export function gaussianSmooth(v: Float64Array, sigma: number): Float64Array {
  const n = v.length
  const out = new Float64Array(n)
  if (sigma < 0.5 || n < 2) {
    out.set(v)
    return out
  }
  const r = Math.min(Math.ceil(sigma * 3), 4 * n)
  const k = new Float64Array(2 * r + 1)
  let ksum = 0
  for (let i = -r; i <= r; i++) ksum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma))
  const m = Math.min(n - 1, Math.max(2, Math.round(sigma)))
  const a0 = lineAt(v, 0, m, 0)
  const a1 = lineAt(v, n - 1 - m, n - 1, n - 1)
  const at = (j: number): number => {
    // Odd reflection about the end samples, repeated if the kernel is longer than the signal.
    let off = 0
    let sign = 1
    for (let guard = 0; guard < 16 && (j < 0 || j >= n); guard++) {
      if (j < 0) {
        off += sign * 2 * a0
        sign = -sign
        j = -j
      } else {
        off += sign * 2 * a1
        sign = -sign
        j = 2 * (n - 1) - j
      }
    }
    j = Math.max(0, Math.min(n - 1, j))
    return off + sign * v[j]
  }
  for (let i = 0; i < n; i++) {
    let s = 0
    if (i - r >= 0 && i + r < n) for (let j = -r; j <= r; j++) s += v[i + j] * k[j + r]
    else for (let j = -r; j <= r; j++) s += at(i + j) * k[j + r]
    out[i] = s / ksum
  }
  return out
}

/**
 * Zoom needed so a frame shifted by (tx, ty px), then rotated by a (rad) and
 * zoomed by e^s about the centre — out = e^s·R(a)·(p + t), the order the
 * compositor applies — still covers a W×H box.
 */
export function zoomNeeded(tx: number, ty: number, a: number, s: number, W: number, H: number, edges?: EdgeShift): number {
  const hw = W / 2
  const hh = H / 2
  let need = 1
  for (const [cx, cy] of [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh]
  ]) {
    // Rolling-shutter correction moves the top and bottom rows on top of the shift/rotation.
    const e = edges ? (cy < 0 ? edges.top : edges.bottom) : null
    const ax = a + (e ? e[2] : 0)
    const sx = tx + (e ? e[0] : 0)
    const sy = ty + (e ? e[1] : 0)
    const cos = Math.cos(ax)
    const sin = Math.sin(ax)
    // Box corner back into the source is p = R(−a)·corner / S − t; it must stay within ±W/2, ±H/2.
    const u = cos * cx + sin * cy
    const v = -sin * cx + cos * cy
    const dx = u >= 0 ? hw + sx : hw - sx
    const dy = v >= 0 ? hh + sy : hh - sy
    if (dx <= 0 || dy <= 0) return Infinity
    need = Math.max(need, Math.abs(u) / dx, Math.abs(v) / dy)
  }
  return need / Math.exp(s)
}

/** Extra [x px, y px, rad] the top and bottom source rows move by (rolling-shutter correction). */
export interface EdgeShift {
  top: [number, number, number]
  bottom: [number, number, number]
}

/** Summed camera path [x, y, a, s] per analysed frame (frame 0 = 0). */
export function cameraPath(a: StabilizeAnalysis, motion = decodeMotion(a.motion, a.frames)): Float64Array[] {
  const n = a.frames
  const path = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)]
  for (let i = 1; i < n; i++) for (let c = 0; c < 4; c++) path[c][i] = path[c][i - 1] + motion[i * 4 + c]
  return path
}

const shutterMemo = new WeakMap<StabilizeAnalysis, Map<number, ShutterModel>>()
function shutterFor(a: StabilizeAnalysis, readout: number): ShutterModel {
  let m = shutterMemo.get(a)
  if (!m) shutterMemo.set(a, (m = new Map()))
  let s = m.get(readout)
  if (!s) m.set(readout, (s = shutterModel(cameraPath(a), readout, decodeShear(a))))
  return s
}

export interface Correction {
  /** Zoom applied to the whole clip. */
  zoom: number
  /** Per frame [tx, ty (px of the analysis frame), a (rad), s (log zoom)]. */
  frames: Float32Array
  /** Share of frames whose correction had to be reduced to fit the zoom cap. */
  limited: number
}

/**
 * Corrections for every analysed frame at a strength level. `readout` (in
 * analysis frames) adds the rolling-shutter correction's row movement to the
 * edges the zoom has to hide.
 */
export function computeCorrection(a: StabilizeAnalysis, level: Exclude<StabilizeLevel, 'off'>, motion = decodeMotion(a.motion, a.frames), readout = 0): Correction {
  const spec = STABILIZE_LEVELS[level]
  const n = a.frames
  const path = cameraPath(a, motion)
  const edges: (EdgeShift | undefined)[] = new Array(n)
  if (readout > 0) {
    const sm = shutterModel(path, readout, decodeShear(a))
    for (let i = 0; i < n; i++) {
      const w = rowWarp(sm, i, 2)
      edges[i] = { top: [w.x[0], w.y[0], w.a[0]], bottom: [w.x[1], w.y[1], w.a[1]] }
    }
  }
  const sigma = spec.sigmaSec * a.fps
  const smooth = path.map((p) => gaussianSmooth(p, sigma))
  const corr = new Float32Array(n * 4)
  let zoom = 1
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 4; c++) corr[i * 4 + c] = smooth[c][i] - path[c][i]
    zoom = Math.max(zoom, zoomNeeded(corr[i * 4], corr[i * 4 + 1], corr[i * 4 + 2], corr[i * 4 + 3], a.width, a.height, edges[i]))
  }
  zoom = Math.min(zoom, spec.maxZoom)
  // Frames that would show edges at the capped zoom: shrink their correction until they fit.
  let limited = 0
  for (let i = 0; i < n; i++) {
    const at = (l: number) => zoomNeeded(corr[i * 4] * l, corr[i * 4 + 1] * l, corr[i * 4 + 2] * l, corr[i * 4 + 3] * l, a.width, a.height, edges[i])
    if (at(1) <= zoom + 1e-9) continue
    limited++
    let lo = 0
    let hi = 1
    for (let k = 0; k < 14; k++) {
      const mid = (lo + hi) / 2
      if (at(mid) <= zoom) lo = mid
      else hi = mid
    }
    for (let c = 0; c < 4; c++) corr[i * 4 + c] *= lo
  }
  return { zoom, frames: corr, limited: n ? limited / n : 0 }
}

// Memo: analysis objects are immutable (immer freezes them), so key by identity.
const memo = new WeakMap<StabilizeAnalysis, Map<string, Correction>>()

export function correctionFor(a: StabilizeAnalysis, level: Exclude<StabilizeLevel, 'off'>, readout = 0): Correction {
  let m = memo.get(a)
  if (!m) memo.set(a, (m = new Map()))
  const key = `${level}:${readout}`
  let c = m.get(key)
  if (!c) m.set(key, (c = computeCorrection(a, level, undefined, readout)))
  return c
}

/** Source span (µs) the analysis covers. */
export function analysisSpan(a: StabilizeAnalysis): { start: Micros; end: Micros } {
  return { start: a.start, end: a.start + Math.round(((a.frames - 1) * 1e6) / a.fps) }
}

/**
 * Content transform at source time `sourceTime` (µs), or null when off / not
 * analysed. Decoders show the frame containing sourceTime + 1 ms, so the
 * correction is that frame's own (a blend of two would leave half the shake);
 * only when the source has more frames than were analysed (120 fps analysed at
 * 60) is it interpolated. Outside the analysed span the nearest end holds.
 */
export function stabilizeAt(st: Stabilization | null | undefined, sourceTime: Micros, sourceFps?: number): StabilizeTransform | null {
  if (!st || st.level === 'off' || !st.analysis || st.analysis.frames < 2) return null
  const a = st.analysis
  const readout = readoutFrames(st)
  const c = correctionFor(a, st.level, readout)
  const interpolate = !!sourceFps && sourceFps > a.fps * 1.2
  const pos = interpolate ? ((sourceTime - a.start) * a.fps) / 1e6 : Math.floor(((sourceTime + SEEK_EPSILON_US - a.start) * a.fps) / 1e6 + 1e-6)
  const f = Math.max(0, Math.min(a.frames - 1, pos))
  const i = Math.min(a.frames - 2, Math.floor(f))
  const u = f - i
  const v = (k: number) => c.frames[i * 4 + k] * (1 - u) + c.frames[(i + 1) * 4 + k] * u
  const out: StabilizeTransform = {
    x: v(0) / a.width,
    y: v(1) / a.height,
    rotation: (v(2) * 180) / Math.PI,
    scale: c.zoom * Math.exp(v(3))
  }
  if (readout > 0) {
    const w = rowWarp(shutterFor(a, readout), f, ROW_KNOTS)
    out.rows = { x: w.x.map((x) => x / a.width), y: w.y.map((y) => y / a.height), a: w.a }
  }
  return out
}

/** Knots of the rolling-shutter row warp (the warp is smooth: a short piece of the camera path). */
export const ROW_KNOTS = 9

/** Decoders show the frame containing t + 1 ms (core/playback/videoSync.ts). */
const SEEK_EPSILON_US = 1000

/** Start of an analysis span snapped down onto the source's frame grid, so analysis frame i = source frame k + i. */
export function snapToFrameGrid(sec: number, fps: number): number {
  if (!(fps > 0)) return sec
  return Math.max(0, Math.floor(sec * fps + 1e-6) / fps)
}
