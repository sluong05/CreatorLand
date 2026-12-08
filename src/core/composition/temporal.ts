/**
 * Temporal effects: smooth slow-mo (frame blending) and motion blur.
 *
 * Both are decided here, in core, so preview and export draw exactly the same
 * thing (resolve.ts attaches the results to each VisualLayer):
 *
 *  - `frameMix`: which source frames a video layer shows and with what weight.
 *    Smooth slow-mo blends the two source frames around the slowed-down
 *    position (linear by position, so motion glides instead of stepping).
 *    Motion blur on fast footage (speed > 1, speed ramps) averages the source
 *    frames the clip skips while the shutter is open.
 *  - motion blur matrices: the layer is drawn once at time t and then averaged
 *    over the shutter window centred on t, each sample moved by the
 *    transform the layer has at that instant (position, scale, rotation from
 *    keyframes, animations, effects and transitions), relative to t.
 *
 * Weights are integers summing to 255: the renderer accumulates samples with
 * globalAlpha = weight / 255 in a float16 canvas ('lighter'), which keeps the
 * sum exact (8-bit alpha steps would otherwise leave the result 1–2% short).
 */
import type { Micros } from '../model/time'
import type { LayerBox } from './resolve'

/** `SEEK_EPSILON` of core/playback/videoSync.ts in µs (not imported: that module imports resolve.ts). */
const SEEK_EPSILON_US = 1000

/** One source frame of a blended video layer. */
export interface FrameMixEntry {
  /** Source time (µs) to decode, same rules as `VisualLayer.sourceTime`. */
  time: Micros
  /** Integer weight; the entries of a mix sum to 255. */
  weight: number
}

/** Canvas 2D affine matrix [a, b, c, d, e, f] (as `setTransform`), in canvas px. */
export type Affine = [number, number, number, number, number, number]

/** Motion blur of one layer: where each shutter sample of the (already drawn) layer goes. */
export interface LayerMotionBlur {
  /** Per sample, the transform from the layer as drawn at t to the layer at that sample's instant. */
  matrices: Affine[]
  /** Integer weights summing to 255, one per matrix. */
  weights: number[]
}

export const DEFAULT_SHUTTER = 0.5
/** Most source frames blended into one output frame. */
export const MAX_MIX_FRAMES = 8
/** Most shutter samples of a moving layer. */
export const MAX_BLUR_SAMPLES = 32
/** Target spacing between neighbouring shutter samples, in canvas px. */
const BLUR_SAMPLE_SPACING = 2
/** Movement over the shutter below this (canvas px) is not blurred. */
const MIN_BLUR_TRAVEL = 1

/** Integer weights proportional to `ws` summing exactly to `total` (largest remainder). */
export function quantizeWeights(ws: readonly number[], total = 255): number[] {
  const sum = ws.reduce((a, b) => a + Math.max(0, b), 0)
  if (!(sum > 0)) return ws.map((_, i) => (i === 0 ? total : 0))
  const exact = ws.map((w) => (Math.max(0, w) / sum) * total)
  const out = exact.map(Math.floor)
  let left = total - out.reduce((a, b) => a + b, 0)
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i)
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++
  return out
}

/** Shutter window length (µs) for a timeline frame rate and a shutter fraction. */
export function shutterDuration(fps: number, shutter: number): Micros {
  const f = fps > 0 ? fps : 30
  return Math.round((Math.min(1, Math.max(0, shutter)) * 1e6) / f)
}

export interface FrameMixInput {
  /** Source time at t (µs), as `sourceTimeAt` returns it. */
  sourceTime: number
  /**
   * Source time at t + shutter (motion blur on), else null. Footage blur looks
   * forward from t so that at 1x the frame shown is exactly the unblurred one.
   */
  sourceAhead: number | null
  /** Shutter window (µs); 0 when motion blur is off. */
  shutter: number
  /** |source µs per timeline µs| at t. */
  rate: number
  /** Smooth slow-mo is on for the clip. */
  slowMo: boolean
  /** Source frame duration (µs). */
  frameDur: number
  /** Last valid source time (µs). */
  mediaMax: number
}

/**
 * The source frames a video layer blends at one instant, or null to show the
 * single frame at `sourceTime` as usual.
 */
export function frameMix(i: FrameMixInput): FrameMixEntry[] | null {
  const fd = i.frameDur
  if (!(fd > 0)) return null
  const st = i.sourceTime
  // Decoders show the frame containing st + SEEK_EPSILON (see core/playback/videoSync.ts):
  // frame positions are measured from there so the grid agrees with what is decoded.
  const pos = st + SEEK_EPSILON_US
  const clampT = (x: number) => Math.round(Math.min(i.mediaMax, Math.max(0, x)))
  // ---- speed blur: footage moving faster than real time averages the frames it skips.
  if (i.sourceAhead != null && i.shutter > 0) {
    const raw = i.sourceAhead - st
    // At 1x the footage already carries its own camera blur: only the extra distance is blurred.
    const extra = Math.abs(raw) - i.shutter
    if (extra >= fd * 0.05) {
      const a = raw >= 0 ? pos : pos - extra
      const b = raw >= 0 ? pos + extra : pos
      const k0 = frameIndex(pos, fd)
      const frames: { k: number; w: number }[] = []
      for (let k = frameIndex(a, fd); k * fd < b; k++) {
        const w = Math.min(b, (k + 1) * fd) - Math.max(a, k * fd)
        if (w > 1e-3) frames.push({ k, w })
      }
      // Too many frames: merge neighbours into MAX_MIX_FRAMES groups (middle frame represents each).
      let groups = frames
      if (frames.length > MAX_MIX_FRAMES) {
        groups = []
        for (let g = 0; g < MAX_MIX_FRAMES; g++) {
          const lo = Math.floor((g * frames.length) / MAX_MIX_FRAMES)
          const hi = Math.floor(((g + 1) * frames.length) / MAX_MIX_FRAMES)
          const part = frames.slice(lo, hi)
          groups.push({ k: part[Math.floor(part.length / 2)].k, w: part.reduce((s, f) => s + f.w, 0) })
        }
      }
      return finishMix(groups.map((f) => ({ time: f.k === k0 ? Math.round(st) : clampT(st + (f.k - k0) * fd), w: f.w })))
    }
  }
  // ---- smooth slow-mo: blend frame k and k+1 by position between them.
  if (i.slowMo && i.rate < 0.999) {
    const w = Math.max(0, pos / fd - frameIndex(pos, fd))
    const next = st + fd
    if (next > i.mediaMax) return null
    return finishMix([
      { time: Math.round(st), w: 1 - w },
      { time: Math.round(next), w }
    ])
  }
  return null
}

/** Index of the source frame containing time `t` on a grid of `fd` (tolerates float error at frame starts). */
function frameIndex(t: number, fd: number): number {
  return Math.floor(t / fd + 1e-6)
}

/** Merge entries with the same time, quantize the weights, drop empty ones; null if one frame remains. */
function finishMix(raw: { time: number; w: number }[]): FrameMixEntry[] | null {
  const byTime = new Map<number, number>()
  for (const r of raw) byTime.set(r.time, (byTime.get(r.time) ?? 0) + r.w)
  const times = [...byTime.keys()].sort((a, b) => a - b)
  const weights = quantizeWeights(times.map((t) => byTime.get(t)!))
  const out = times.map((time, k) => ({ time, weight: weights[k] })).filter((e) => e.weight > 0)
  return out.length > 1 ? out : null
}

// ---------------------------------------------------------------------------
// Motion blur from movement
// ---------------------------------------------------------------------------

/** Matrix taking the unit square [-0.5, 0.5]² to the layer box in canvas px. */
export function boxMatrix(b: LayerBox): Affine {
  const r = (b.rotation * Math.PI) / 180
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  const w = b.width * (b.flipH ? -1 : 1)
  const h = b.height * (b.flipV ? -1 : 1)
  return [cos * w, sin * w, -sin * h, cos * h, b.cx, b.cy]
}

export function multiply(m: Affine, n: Affine): Affine {
  // m ∘ n (apply n first)
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5]
  ]
}

export function invert(m: Affine): Affine | null {
  const det = m[0] * m[3] - m[1] * m[2]
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

/** Transform from the layer drawn with box `from` to the same layer with box `to`. */
export function relativeMatrix(from: LayerBox, to: LayerBox): Affine | null {
  const inv = invert(boxMatrix(from))
  return inv ? multiply(boxMatrix(to), inv) : null
}

function corners(b: LayerBox): [number, number][] {
  const m = boxMatrix(b)
  return [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5]
  ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
}

/** Longest distance any corner of the box travels along `boxes` (canvas px). */
export function cornerTravel(boxes: readonly LayerBox[]): number {
  let best = 0
  const pts = boxes.map(corners)
  for (let c = 0; c < 4; c++) {
    let len = 0
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][c][0] - pts[i - 1][c][0], pts[i][c][1] - pts[i - 1][c][1])
    best = Math.max(best, len)
  }
  return best
}

/**
 * Motion blur of a layer drawn with box `center` (its box at t), given its box
 * at any instant of the shutter window (`boxAt(f)`, f = 0..1 through the
 * window). Null when it barely moves.
 */
export function motionBlurSamples(center: LayerBox, boxAt: (f: number) => LayerBox): LayerMotionBlur | null {
  if (center.width === 0 || center.height === 0) return null
  const probe = [0, 0.25, 0.5, 0.75, 1].map(boxAt)
  const travel = cornerTravel(probe)
  if (!(travel >= MIN_BLUR_TRAVEL)) return null
  const n = Math.min(MAX_BLUR_SAMPLES, Math.max(2, Math.ceil(travel / BLUR_SAMPLE_SPACING)))
  const matrices: Affine[] = []
  for (let j = 0; j < n; j++) {
    const m = relativeMatrix(center, boxAt((j + 0.5) / n))
    if (m) matrices.push(m)
  }
  if (matrices.length < 2) return null
  return { matrices, weights: quantizeWeights(matrices.map(() => 1)) }
}
