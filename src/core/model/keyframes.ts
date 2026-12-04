/**
 * Keyframe evaluation. Shared by preview and export so animations match exactly.
 *
 * A property's value at clip-local time t:
 *  - no keyframes            -> the static value stored on the clip
 *  - before the first key    -> first key's value
 *  - after the last key      -> last key's value
 *  - between k[i] and k[i+1] -> interpolated using k[i].easing
 */
import { createId } from './ids'
import type { Micros } from './time'
import type { Clip, Easing, Keyframe, KeyframeMap } from './types'

/** Cubic-bezier-free easing curves (match CSS ease-in/out shapes closely enough and are exact to reproduce). */
export function applyEasing(easing: Easing, p: number): number {
  const x = p < 0 ? 0 : p > 1 ? 1 : p
  switch (easing) {
    case 'linear':
      return x
    case 'ease-in':
      return x * x * x
    case 'ease-out':
      return 1 - Math.pow(1 - x, 3)
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
    case 'hold':
      return 0
  }
}

export function interpolateKeyframes(keys: readonly Keyframe[], t: Micros): number | undefined {
  if (keys.length === 0) return undefined
  if (t <= keys[0].time) return keys[0].value
  const last = keys[keys.length - 1]
  if (t >= last.time) return last.value
  // Binary search for the segment containing t.
  let lo = 0
  let hi = keys.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (keys[mid].time <= t) lo = mid
    else hi = mid
  }
  const a = keys[lo]
  const b = keys[hi]
  const span = b.time - a.time
  if (span <= 0) return b.value
  const p = applyEasing(a.easing, (t - a.time) / span)
  return a.value + (b.value - a.value) * p
}

/** Read a numeric property by dot path ('visual.transform.x'). Supports 'visual.effects.<id>.<param>'. */
export function getPath(obj: unknown, path: string): number | undefined {
  const parts = path.split('.')
  let cur: unknown = obj
  for (let i = 0; i < parts.length; i++) {
    if (cur == null) return undefined
    const key = parts[i]
    if (Array.isArray(cur)) {
      // effects are addressed by id
      cur = cur.find((e: { id?: string }) => e && e.id === key)
      if (cur && i + 1 < parts.length && parts[i + 1] !== 'params') cur = (cur as { params?: unknown }).params
    } else {
      cur = (cur as Record<string, unknown>)[key]
    }
  }
  return typeof cur === 'number' ? cur : undefined
}

/** Write a numeric property by dot path. Intended for immer drafts. Returns false if the path doesn't exist. */
export function setPath(obj: unknown, path: string, value: number): boolean {
  const parts = path.split('.')
  let cur: unknown = obj
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur == null) return false
    const key = parts[i]
    if (Array.isArray(cur)) {
      cur = cur.find((e: { id?: string }) => e && e.id === key)
      if (cur && parts[i + 1] !== 'params') cur = (cur as { params?: unknown }).params
    } else {
      cur = (cur as Record<string, unknown>)[key]
    }
  }
  if (cur == null || typeof cur !== 'object') return false
  const last = parts[parts.length - 1]
  if (typeof (cur as Record<string, unknown>)[last] !== 'number') return false
  ;(cur as Record<string, number>)[last] = value
  return true
}

/** Value of a numeric clip property at clip-local time, honoring keyframes. */
export function evaluateProperty(clip: Clip, path: string, localTime: Micros): number | undefined {
  const keys = clip.keyframes[path]
  if (keys && keys.length > 0) return interpolateKeyframes(keys, localTime)
  return getPath(clip, path)
}

/**
 * Insert or replace a keyframe at `time` (keys within `tolerance` µs are
 * considered the same key). Keeps the list sorted. Mutates `map`.
 */
export function upsertKeyframe(
  map: KeyframeMap,
  path: string,
  time: Micros,
  value: number,
  easing: Easing = 'linear',
  tolerance: Micros = 1000
): Keyframe {
  const list = (map[path] ??= [])
  const existing = list.find((k) => Math.abs(k.time - time) <= tolerance)
  if (existing) {
    existing.value = value
    return existing
  }
  const key: Keyframe = { id: createId('kf'), time, value, easing }
  list.push(key)
  list.sort((a, b) => a.time - b.time)
  return key
}

export function removeKeyframe(map: KeyframeMap, path: string, keyId: string): void {
  const list = map[path]
  if (!list) return
  const i = list.findIndex((k) => k.id === keyId)
  if (i >= 0) list.splice(i, 1)
  if (list.length === 0) delete map[path]
}

/**
 * Re-base keyframes onto the clip-local window [from, to]: keys inside are
 * shifted by -from; if animation existed outside the window, boundary keys
 * holding the interpolated value are inserted so the visible animation is
 * unchanged. Used by split and trim-start. Returns a new map.
 */
export function sliceKeyframes(map: KeyframeMap, from: Micros, to: Micros): KeyframeMap {
  const out: KeyframeMap = {}
  for (const [path, keys] of Object.entries(map)) {
    if (keys.length === 0) continue
    const inside = keys.filter((k) => k.time >= from && k.time <= to).map((k) => ({ ...k, time: k.time - from }))
    const startVal = interpolateKeyframes(keys, from)!
    const endVal = interpolateKeyframes(keys, to)!
    const segEasing = keys.filter((k) => k.time <= from).pop()?.easing ?? keys[0].easing
    if (!inside.some((k) => k.time === 0)) inside.unshift({ id: createId('kf'), time: 0, value: startVal, easing: segEasing })
    const lastEasing = keys.filter((k) => k.time <= to).pop()?.easing ?? 'linear'
    if (!inside.some((k) => k.time === to - from)) inside.push({ id: createId('kf'), time: to - from, value: endVal, easing: lastEasing })
    out[path] = inside
  }
  return out
}
