/**
 * Pen mask editing. Like keyframeOps, every function mutates a clip draft
 * (inside editorStore.apply) so each edit is one undo step.
 *
 * Animation model: each anchor coordinate is an ordinary keyframable number at
 * 'visual.mask.points.<i>.<x|y|inX|inY|outX|outY>'. The path is keyed as a
 * WHOLE: once any point is animated, every coordinate of every point gets a
 * key at the same times, so the shape morphs smoothly between path keyframes
 * (CapCut-style "mask path" keyframes). Adding or deleting an anchor keeps the
 * keys of the other anchors (indices are shifted).
 */
import { evaluateProperty, upsertKeyframe, KEYFRAME_TIME_TOLERANCE } from '../model/keyframes'
import type { Micros } from '../model/time'
import type { MaskPoint, VisualClip } from '../model/types'

export const POINT_KEYS = ['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const
export type PointKey = (typeof POINT_KEYS)[number]

export const PATH_PREFIX = 'visual.mask.points.'

export const pointPath = (i: number, k: PointKey) => `${PATH_PREFIX}${i}.${k}`

export function isPathKeyPath(path: string): boolean {
  return path.startsWith(PATH_PREFIX)
}

/** Every keyframe path of the clip's pen path. */
export function pathKeyPaths(clip: VisualClip): string[] {
  return Object.keys(clip.keyframes).filter((p) => isPathKeyPath(p) && clip.keyframes[p].length > 0)
}

export function isPathAnimated(clip: VisualClip): boolean {
  return pathKeyPaths(clip).length > 0
}

/** Sorted, de-duplicated times of all path keyframes. */
export function pathKeyTimes(clip: VisualClip): Micros[] {
  const times: Micros[] = []
  for (const p of pathKeyPaths(clip))
    for (const k of clip.keyframes[p]) if (!times.some((t) => Math.abs(t - k.time) <= KEYFRAME_TIME_TOLERANCE)) times.push(k.time)
  return times.sort((a, b) => a - b)
}

/** Anchors as rendered at clip-local `local` (keyframes applied). */
export function pointsAt(clip: VisualClip, local: Micros): MaskPoint[] {
  const pts = clip.visual.mask.points ?? []
  return pts.map((p, i) => {
    const out = { ...p }
    for (const k of POINT_KEYS) out[k] = evaluateProperty(clip, pointPath(i, k), local) ?? p[k]
    return out
  })
}

/**
 * Set all anchors at `local`. Animated paths get (or update) a key for every
 * coordinate at `local`; static paths just change.
 */
export function setPoints(clip: VisualClip, points: readonly MaskPoint[], local: Micros): void {
  const animated = isPathAnimated(clip)
  const m = clip.visual.mask
  const prev = m.points ?? []
  if (points.length !== prev.length) throw new Error('setPoints cannot change the anchor count')
  if (!animated) {
    m.points = points.map((p) => ({ ...p }))
    return
  }
  points.forEach((p, i) => {
    for (const k of POINT_KEYS) upsertKeyframe(clip.keyframes, pointPath(i, k), local, p[k], 'linear', KEYFRAME_TIME_TOLERANCE)
  })
}

/** Toggle a whole-path keyframe at `local`. Returns true when a key now exists there. */
export function togglePathKeyframe(clip: VisualClip, local: Micros): boolean {
  const pts = clip.visual.mask.points ?? []
  if (!pts.length) return false
  const times = pathKeyTimes(clip)
  const here = times.find((t) => Math.abs(t - local) <= KEYFRAME_TIME_TOLERANCE)
  if (here === undefined) {
    const now = pointsAt(clip, local)
    now.forEach((p, i) => {
      for (const k of POINT_KEYS) upsertKeyframe(clip.keyframes, pointPath(i, k), local, p[k], 'linear', KEYFRAME_TIME_TOLERANCE)
    })
    return true
  }
  const now = pointsAt(clip, local)
  for (const p of pathKeyPaths(clip)) {
    clip.keyframes[p] = clip.keyframes[p].filter((k) => Math.abs(k.time - here) > KEYFRAME_TIME_TOLERANCE)
    if (!clip.keyframes[p].length) delete clip.keyframes[p]
  }
  // Last key gone: the static path becomes what was shown, so nothing jumps.
  if (!isPathAnimated(clip)) clip.visual.mask.points = now
  return false
}

/** Append an anchor (at the end of the path). Animated paths key it at every path key time. */
export function appendPoint(clip: VisualClip, point: MaskPoint): void {
  const m = clip.visual.mask
  const pts = (m.points ??= [])
  const i = pts.length
  const times = pathKeyTimes(clip)
  pts.push({ ...point })
  for (const t of times) for (const k of POINT_KEYS) upsertKeyframe(clip.keyframes, pointPath(i, k), t, point[k], 'linear', KEYFRAME_TIME_TOLERANCE)
}

/**
 * Insert an anchor before index `at` (0..length). Keys of later anchors move up
 * one index; the new anchor is keyed at every path key time with `point`.
 */
export function insertPoint(clip: VisualClip, at: number, point: MaskPoint): void {
  const m = clip.visual.mask
  const pts = (m.points ??= [])
  const idx = Math.max(0, Math.min(pts.length, at))
  const times = pathKeyTimes(clip)
  for (let i = pts.length - 1; i >= idx; i--) {
    for (const k of POINT_KEYS) {
      const from = pointPath(i, k)
      if (clip.keyframes[from]) {
        clip.keyframes[pointPath(i + 1, k)] = clip.keyframes[from]
        delete clip.keyframes[from]
      }
    }
  }
  pts.splice(idx, 0, { ...point })
  for (const t of times) for (const k of POINT_KEYS) upsertKeyframe(clip.keyframes, pointPath(idx, k), t, point[k], 'linear', KEYFRAME_TIME_TOLERANCE)
}

/** Delete anchor `i`; later anchors' keys move down one index. */
export function deletePoint(clip: VisualClip, i: number): void {
  const pts = clip.visual.mask.points ?? []
  if (i < 0 || i >= pts.length) return
  for (const k of POINT_KEYS) delete clip.keyframes[pointPath(i, k)]
  for (let j = i + 1; j < pts.length; j++) {
    for (const k of POINT_KEYS) {
      const from = pointPath(j, k)
      if (clip.keyframes[from]) {
        clip.keyframes[pointPath(j - 1, k)] = clip.keyframes[from]
        delete clip.keyframes[from]
      }
    }
  }
  pts.splice(i, 1)
  if (pts.length < 3) clip.visual.mask.closed = false
}

/** Remove the whole path and its keys. */
export function clearPath(clip: VisualClip): void {
  for (const p of Object.keys(clip.keyframes)) if (isPathKeyPath(p)) delete clip.keyframes[p]
  clip.visual.mask.points = []
  clip.visual.mask.closed = false
}

/** Remove every path key at one time (the keyframe panel's delete). */
export function removePathKeysAt(clip: VisualClip, time: Micros): void {
  const now = pointsAt(clip, time)
  for (const p of pathKeyPaths(clip)) {
    clip.keyframes[p] = clip.keyframes[p].filter((k) => Math.abs(k.time - time) > KEYFRAME_TIME_TOLERANCE)
    if (!clip.keyframes[p].length) delete clip.keyframes[p]
  }
  if (!isPathAnimated(clip)) clip.visual.mask.points = now
}

/** Make a corner anchor smooth (handles along the neighbours' direction) or a smooth one sharp. */
export function toggleSmooth(points: MaskPoint[], i: number): MaskPoint[] {
  const out = points.map((p) => ({ ...p }))
  const p = out[i]
  if (!p) return out
  if (p.inX || p.inY || p.outX || p.outY) {
    p.inX = p.inY = p.outX = p.outY = 0
    return out
  }
  const n = out.length
  const a = out[(i + n - 1) % n]
  const b = out[(i + 1) % n]
  let dx = b.x - a.x
  let dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  dx /= len
  dy /= len
  const reach = 0.3 * Math.min(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(b.x - p.x, b.y - p.y))
  p.outX = dx * reach
  p.outY = dy * reach
  p.inX = -p.outX
  p.inY = -p.outY
  return out
}


