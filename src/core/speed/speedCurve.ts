/**
 * Speed curves (smooth speed ramps).
 *
 * A curve is a list of control points (u, v): u is a position in the clip as a
 * fraction of its TIMELINE duration and v the playback speed there. Between
 * points the speed eases smoothly (cosine), so ramps have no sudden jumps.
 *
 * The clip keeps the usual invariant `duration × speed = source span`: `speed`
 * holds the AVERAGE rate, mean(v). So every other part of the app that treats
 * the clip as constant-speed still sees the right span, and only the mapping
 * inside the clip differs:
 *
 *     source(u) = sourceIn + span × F(u),   F(u) = ∫₀ᵘ v / ∫₀¹ v
 *     instantaneous rate(u) = speed × v(u) / mean(v)  (= v(u) for a fresh curve)
 *
 * F is tabulated once per curve object (projects are immutable, so a WeakMap
 * keyed by the curve is a safe cache) and inverted by binary search.
 */
import type { Micros } from '../model/time'
import type { MediaClip, SpeedCurve, SpeedPoint } from '../model/types'

export const MIN_CURVE_SPEED = 0.1
export const MAX_CURVE_SPEED = 10
const TABLE_SIZE = 1024

export interface SpeedPreset {
  id: string
  name: string
  description: string
  points: SpeedPoint[]
}

const P = (u: number, speed: number): SpeedPoint => ({ u, speed })

/** Built-in ramps. Names are our own; shapes are the common editing ramps. */
export const SPEED_PRESETS: SpeedPreset[] = [
  { id: 'hero', name: 'Hero', description: 'Normal, slow-motion in the middle, normal', points: [P(0, 1), P(0.3, 1), P(0.45, 0.25), P(0.6, 0.25), P(0.75, 1), P(1, 1)] },
  { id: 'montage', name: 'Montage', description: 'Fast, slow in the middle, fast', points: [P(0, 3), P(0.35, 3), P(0.5, 0.6), P(0.65, 3), P(1, 3)] },
  { id: 'bullet', name: 'Bullet time', description: 'Fast run-in, long slow-motion, fast exit', points: [P(0, 4), P(0.2, 4), P(0.35, 0.2), P(0.75, 0.2), P(0.9, 4), P(1, 4)] },
  { id: 'flash-in', name: 'Flash in', description: 'Starts very fast and settles to normal', points: [P(0, 6), P(0.25, 6), P(0.5, 1), P(1, 1)] },
  { id: 'flash-out', name: 'Flash out', description: 'Normal, then speeds away', points: [P(0, 1), P(0.5, 1), P(0.75, 6), P(1, 6)] },
  { id: 'ramp-up', name: 'Ramp up', description: 'Slow start accelerating to fast', points: [P(0, 0.5), P(1, 3)] },
  { id: 'ramp-down', name: 'Ramp down', description: 'Fast start slowing to slow motion', points: [P(0, 3), P(1, 0.5)] },
  { id: 'pulse', name: 'Pulse', description: 'Alternating fast and slow beats', points: [P(0, 2), P(0.2, 0.5), P(0.4, 2), P(0.6, 0.5), P(0.8, 2), P(1, 0.5)] },
  { id: 'jump-cut', name: 'Jump cut', description: 'Fast and slow in sharp steps: fast, slow, fast, slow, fast', points: [P(0, 4), P(0.18, 4), P(0.2, 0.5), P(0.4, 0.5), P(0.42, 4), P(0.58, 4), P(0.6, 0.5), P(0.8, 0.5), P(0.82, 4), P(1, 4)] }
]

export function presetCurve(id: string): SpeedCurve {
  const pr = SPEED_PRESETS.find((x) => x.id === id)
  if (!pr) throw new Error(`Unknown speed preset ${id}`)
  return { preset: pr.id, points: pr.points.map((p) => ({ ...p })) }
}

/** Sort, clamp and pin the end points of a curve to u = 0 and u = 1. */
export function normalizeCurve(points: readonly SpeedPoint[]): SpeedPoint[] {
  const pts = points
    .filter((p) => Number.isFinite(p.u) && Number.isFinite(p.speed))
    .map((p) => ({ u: Math.min(1, Math.max(0, p.u)), speed: Math.min(MAX_CURVE_SPEED, Math.max(MIN_CURVE_SPEED, p.speed)) }))
    .sort((a, b) => a.u - b.u)
  if (pts.length === 0) return [P(0, 1), P(1, 1)]
  if (pts[0].u > 0) pts.unshift({ u: 0, speed: pts[0].speed })
  else pts[0].u = 0
  if (pts[pts.length - 1].u < 1) pts.push({ u: 1, speed: pts[pts.length - 1].speed })
  else pts[pts.length - 1].u = 1
  // Drop exact duplicates in u (keep the later one).
  return pts.filter((p, i) => i === pts.length - 1 || pts[i + 1].u > p.u || i === 0)
}

/** Speed multiplier v(u) with cosine easing between control points. */
export function curveSpeedAt(points: readonly SpeedPoint[], u: number): number {
  const n = points.length
  if (n === 0) return 1
  if (u <= points[0].u) return points[0].speed
  if (u >= points[n - 1].u) return points[n - 1].speed
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid].u <= u) lo = mid
    else hi = mid
  }
  const a = points[lo]
  const b = points[hi]
  const span = b.u - a.u
  if (span <= 0) return b.speed
  const x = (u - a.u) / span
  const e = (1 - Math.cos(Math.PI * x)) / 2
  return a.speed + (b.speed - a.speed) * e
}

interface CurveTable {
  /** F at u = i / TABLE_SIZE, F[0] = 0, F[N] = 1. */
  F: Float64Array
  /** mean(v) over [0, 1]. */
  mean: number
}

const tables = new WeakMap<object, CurveTable>()

function tableFor(curve: SpeedCurve): CurveTable {
  let t = tables.get(curve)
  if (t) return t
  const N = TABLE_SIZE
  const F = new Float64Array(N + 1)
  let acc = 0
  // Simpson-ish: trapezoid over a fine grid is plenty (error << 1 frame).
  let prev = curveSpeedAt(curve.points, 0)
  for (let i = 1; i <= N; i++) {
    const v = curveSpeedAt(curve.points, i / N)
    acc += (prev + v) / 2 / N
    F[i] = acc
    prev = v
  }
  for (let i = 1; i <= N; i++) F[i] /= acc
  F[N] = 1
  t = { F, mean: acc }
  tables.set(curve, t)
  return t
}

/** Mean speed of a curve over the clip (what `clip.speed` becomes when it is applied). */
export function curveMeanSpeed(curve: SpeedCurve): number {
  return tableFor(curve).mean
}

/** Fraction of the source span played by clip position u (0..1). Monotone, F(0)=0, F(1)=1. */
export function curveProgress(curve: SpeedCurve, u: number): number {
  if (u <= 0) return 0
  if (u >= 1) return 1
  const { F } = tableFor(curve)
  const x = u * TABLE_SIZE
  const i = Math.floor(x)
  return F[i] + (F[i + 1] - F[i]) * (x - i)
}

/** Inverse of curveProgress: clip position at which fraction f of the source span is reached. */
export function curveInverse(curve: SpeedCurve, f: number): number {
  if (f <= 0) return 0
  if (f >= 1) return 1
  const { F } = tableFor(curve)
  let lo = 0
  let hi = TABLE_SIZE
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (F[mid] <= f) lo = mid
    else hi = mid
  }
  const d = F[hi] - F[lo]
  return (lo + (d > 0 ? (f - F[lo]) / d : 0)) / TABLE_SIZE
}

export function hasSpeedCurve(clip: Pick<MediaClip, 'speedCurve'>): boolean {
  return !!clip.speedCurve && clip.speedCurve.points.length > 0
}

/**
 * Source offset (µs from sourceIn, before reverse) played at clip-local time
 * `local`, for a curved clip. Returns a fractional value; callers round.
 */
export function curvedSourceOffset(clip: Pick<MediaClip, 'speedCurve' | 'duration' | 'speed'>, local: number): number {
  const span = clip.duration * clip.speed
  if (!clip.speedCurve || clip.duration <= 0) return local * clip.speed
  return span * curveProgress(clip.speedCurve, local / clip.duration)
}

/** Clip-local time at which source offset `off` (µs from sourceIn, before reverse) plays. */
export function curvedLocalAt(clip: Pick<MediaClip, 'speedCurve' | 'duration' | 'speed'>, off: number): number {
  const span = clip.duration * clip.speed
  if (!clip.speedCurve || span <= 0) return clip.speed > 0 ? off / clip.speed : 0
  return clip.duration * curveInverse(clip.speedCurve, off / span)
}

/** Instantaneous playback rate (source s per timeline s) at clip-local time. */
export function instantSpeed(clip: Pick<MediaClip, 'speedCurve' | 'duration' | 'speed'>, local: number): number {
  if (!clip.speedCurve || clip.duration <= 0) return clip.speed
  const u = Math.min(1, Math.max(0, local / clip.duration))
  return (clip.speed * curveSpeedAt(clip.speedCurve.points, u)) / curveMeanSpeed(clip.speedCurve)
}

/**
 * Piecewise-constant approximation of a curved clip for audio scheduling:
 * consecutive steps of at most `maxStepUs` timeline µs whose source offsets
 * tile the span exactly (each step's rate = its source length / its length).
 */
export interface SpeedStep {
  /** Clip-local timeline range. */
  localStart: number
  localEnd: number
  /** Source offsets from sourceIn (forward direction). */
  srcStart: number
  srcEnd: number
  rate: number
}

export function speedSteps(clip: Pick<MediaClip, 'speedCurve' | 'duration' | 'speed'>, maxStepUs = 40_000): SpeedStep[] {
  const D = clip.duration
  if (D <= 0) return []
  if (!clip.speedCurve) return [{ localStart: 0, localEnd: D, srcStart: 0, srcEnd: D * clip.speed, rate: clip.speed }]
  const n = Math.max(1, Math.ceil(D / maxStepUs))
  const out: SpeedStep[] = []
  let prevSrc = 0
  for (let i = 0; i < n; i++) {
    const a = (D * i) / n
    const b = (D * (i + 1)) / n
    const src = curvedSourceOffset(clip, b)
    out.push({ localStart: a, localEnd: b, srcStart: prevSrc, srcEnd: src, rate: (src - prevSrc) / (b - a) })
    prevSrc = src
  }
  return out
}

/**
 * Restrict a curved clip to clip positions [u0, u1] (used by trim and split).
 * Returns the new source offset of u0 (µs from the old sourceIn), the new span,
 * and the resampled curve over the sub-range.
 */
export function subCurve(
  clip: Pick<MediaClip, 'speedCurve' | 'duration' | 'speed'>,
  u0: number,
  u1: number
): { srcStart: number; span: number; curve: SpeedCurve } {
  const curve = clip.speedCurve!
  const a = Math.max(0, Math.min(1, u0))
  const b = Math.max(a + 1e-6, Math.min(1, u1))
  const span = clip.duration * clip.speed
  const srcStart = span * curveProgress(curve, a)
  const srcEnd = span * curveProgress(curve, b)
  // Keep the original control points inside the range plus a dense resample so the shape survives.
  const us = new Set<number>()
  for (let i = 0; i <= 16; i++) us.add(a + ((b - a) * i) / 16)
  for (const p of curve.points) if (p.u > a && p.u < b) us.add(p.u)
  const points = [...us]
    .sort((x, y) => x - y)
    .map((u) => ({ u: (u - a) / (b - a), speed: curveSpeedAt(curve.points, u) }))
  return { srcStart, span: srcEnd - srcStart, curve: { preset: 'custom', points: normalizeCurve(points) } }
}

/** Timeline duration a span of source would take under a curve (span / mean(v)). */
export function curvedDuration(span: Micros, curve: SpeedCurve): Micros {
  return Math.max(1, Math.round(span / curveMeanSpeed(curve)))
}
