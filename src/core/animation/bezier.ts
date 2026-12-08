/**
 * Cubic-bezier easing curves for the keyframe graph editor.
 *
 * A curve runs from (0,0) to (1,1) with handles (x1,y1) and (x2,y2), exactly
 * like CSS `cubic-bezier()`: x is the fraction of time between two keys and y
 * the fraction of the value change. Evaluation and subdivision are pure math
 * shared by preview, export and the editor UI.
 */
import type { BezierHandles, Easing } from '../model/types'

type Pt = [number, number]

/** Handle x values are clamped to 0..1 (so time never runs backwards); y to -0.6..1.6 (room for overshoot; the graph editor shows exactly this range). */
export const BEZIER_Y_MIN = -0.6
export const BEZIER_Y_MAX = 1.6

export function clampHandles(b: readonly number[]): BezierHandles {
  const cx = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
  const cy = (v: number) => (Number.isFinite(v) ? Math.min(BEZIER_Y_MAX, Math.max(BEZIER_Y_MIN, v)) : 0)
  return [cx(b[0]), cy(b[1]), cx(b[2]), cy(b[3])]
}

export function isValidHandles(b: unknown): b is BezierHandles {
  return Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number' && Number.isFinite(v)) && b[0] >= 0 && b[0] <= 1 && b[2] >= 0 && b[2] <= 1
}

function coord(a1: number, a2: number, t: number): number {
  // Cubic with P0 = 0, P3 = 1.
  const u = 1 - t
  return 3 * u * u * t * a1 + 3 * u * t * t * a2 + t * t * t
}

function coordDeriv(a1: number, a2: number, t: number): number {
  const u = 1 - t
  return 3 * u * u * a1 + 6 * u * t * (a2 - a1) + 3 * t * t * (1 - a2)
}

/** Curve parameter t whose x equals `x` (x is monotone because x1, x2 are in 0..1). */
export function tForX(b: readonly number[], x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const [x1, , x2] = b
  // Newton first (fast), then bisection as a safe fallback.
  let t = x
  for (let i = 0; i < 8; i++) {
    const err = coord(x1, x2, t) - x
    if (Math.abs(err) < 1e-7) return t
    const d = coordDeriv(x1, x2, t)
    if (Math.abs(d) < 1e-6) break
    t -= err / d
    if (t < 0 || t > 1) break
  }
  let lo = 0
  let hi = 1
  t = x
  for (let i = 0; i < 60; i++) {
    const v = coord(x1, x2, t)
    if (Math.abs(v - x) < 1e-9) break
    if (v < x) lo = t
    else hi = t
    t = (lo + hi) / 2
  }
  return t
}

/** Eased progress (y) at time fraction `x`. */
export function evalBezier(b: readonly number[], x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  return coord(b[1], b[3], tForX(b, x))
}

/** Point on the curve at parameter t (for drawing). */
export function bezierPoint(b: readonly number[], t: number): Pt {
  return [coord(b[0], b[2], t), coord(b[1], b[3], t)]
}

function lerp(a: Pt, c: Pt, t: number): Pt {
  return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t]
}

/** Polar form (blossom) of the cubic: control points of any sub-curve come from it. */
function blossom(P: Pt[], u: number, v: number, w: number): Pt {
  const a = [lerp(P[0], P[1], u), lerp(P[1], P[2], u), lerp(P[2], P[3], u)]
  const b = [lerp(a[0], a[1], v), lerp(a[1], a[2], v)]
  return lerp(b[0], b[1], w)
}

/**
 * The part of curve `b` between time fractions p0 < p1, renormalised to its
 * own (0,0)–(1,1) box so it can be used as the easing of a shorter segment
 * with the values at p0 and p1 as its ends. Returns null when the value does
 * not change across the piece (the curve cannot be renormalised).
 */
export function bezierPiece(b: readonly number[], p0: number, p1: number): BezierHandles | null {
  const P: Pt[] = [
    [0, 0],
    [b[0], b[1]],
    [b[2], b[3]],
    [1, 1]
  ]
  const t0 = tForX(b, Math.max(0, Math.min(1, p0)))
  const t1 = tForX(b, Math.max(0, Math.min(1, p1)))
  const Q = [blossom(P, t0, t0, t0), blossom(P, t0, t0, t1), blossom(P, t0, t1, t1), blossom(P, t1, t1, t1)]
  const dx = Q[3][0] - Q[0][0]
  const dy = Q[3][1] - Q[0][1]
  if (dx < 1e-9 || Math.abs(dy) < 1e-9) return null
  const nx = (p: Pt) => (p[0] - Q[0][0]) / dx
  const ny = (p: Pt) => (p[1] - Q[0][1]) / dy
  return [nx(Q[1]), ny(Q[1]), nx(Q[2]), ny(Q[2])]
}

/** Closest bezier to each named easing (used as the starting point when the graph editor opens on a preset). */
export function easingAsBezier(easing: Easing, bezier?: readonly number[]): BezierHandles {
  switch (easing) {
    case 'bezier':
      return bezier && isValidHandles(bezier) ? [bezier[0], bezier[1], bezier[2], bezier[3]] : [0.25, 0.1, 0.25, 1]
    case 'ease-in':
      return [0.32, 0, 0.67, 0]
    case 'ease-out':
      return [0.33, 1, 0.68, 1]
    case 'ease-in-out':
      return [0.65, 0, 0.35, 1]
    default:
      return [0, 0, 1, 1]
  }
}

export interface CurvePreset {
  id: string
  label: string
  handles: BezierHandles
}

/** One-click curves shown in the graph editor. */
export const CURVE_PRESETS: CurvePreset[] = [
  { id: 'linear', label: 'Linear', handles: [0, 0, 1, 1] },
  { id: 'smooth', label: 'Smooth', handles: [0.25, 0.1, 0.25, 1] },
  { id: 'in', label: 'Ease in', handles: [0.32, 0, 0.67, 0] },
  { id: 'out', label: 'Ease out', handles: [0.33, 1, 0.68, 1] },
  { id: 'in-out', label: 'Ease in-out', handles: [0.65, 0, 0.35, 1] },
  { id: 'snap', label: 'Snap', handles: [0.9, 0, 0.1, 1] },
  { id: 'whoosh', label: 'Whoosh', handles: [0.16, 1, 0.3, 1] },
  { id: 'overshoot', label: 'Overshoot', handles: [0.34, 1.56, 0.64, 1] },
  { id: 'anticipate', label: 'Anticipate', handles: [0.36, -0.4, 0.66, 1] },
  { id: 'bounce-back', label: 'Back in-out', handles: [0.68, -0.6, 0.32, 1.6] }
]
