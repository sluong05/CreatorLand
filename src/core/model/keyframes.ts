/**
 * Keyframe evaluation. Shared by preview and export so animations match exactly.
 *
 * A property's value at clip-local time t:
 *  - no keyframes            -> the static value stored on the clip
 *  - before the first key    -> first key's value
 *  - after the last key      -> last key's value
 *  - between k[i] and k[i+1] -> interpolated using k[i].easing
 */
import { bezierPiece, evalBezier, isValidHandles } from '../animation/bezier'
import { createId } from './ids'
import type { Micros } from './time'
import type { Clip, Easing, Keyframe, KeyframeMap } from './types'

/** Cubic-bezier-free easing curves (match CSS ease-in/out shapes closely enough and are exact to reproduce). */
export function applyEasing(easing: Easing, p: number, bezier?: readonly number[]): number {
  const x = p < 0 ? 0 : p > 1 ? 1 : p
  switch (easing) {
    case 'bezier':
      return bezier && isValidHandles(bezier) ? evalBezier(bezier, x) : x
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
  const p = applyEasing(a.easing, (t - a.time) / span, a.bezier)
  return a.value + (b.value - a.value) * p
}

/**
 * Colour properties ('#rrggbb' strings, e.g. 'text.color') are keyframed as a
 * packed 0xRRGGBB number and interpolated per channel. Only these paths are
 * treated as colours, so other string fields never become numbers.
 */
export const COLOR_KEYFRAME_PATHS: ReadonlySet<string> = new Set(['text.color', 'text.stroke.color'])

export function hexToPacked(v: string): number | undefined {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(v.trim())
  if (!m) return undefined
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return parseInt(hex, 16)
}

export function packedToHex(n: number): string {
  const v = Math.max(0, Math.min(0xffffff, Math.round(n)))
  return `#${v.toString(16).padStart(6, '0')}`
}

/** Per-channel interpolation of packed colours (the easing curve is shared by the three channels). */
function interpolateColorKeys(keys: readonly Keyframe[], t: Micros): number | undefined {
  const ch = (shift: number) => interpolateKeyframes(keys.map((k) => ({ ...k, value: (Math.round(k.value) >> shift) & 0xff })), t) ?? 0
  if (!keys.length) return undefined
  const c = (shift: number) => Math.max(0, Math.min(255, Math.round(ch(shift))))
  return (c(16) << 16) | (c(8) << 8) | c(0)
}

/** Read a numeric property by dot path ('visual.transform.x'). Supports 'visual.effects.<id>.<param>'. */
export function getPath(obj: unknown, path: string): number | undefined {
  const parts = path.split('.')
  let cur: unknown = obj
  for (let i = 0; i < parts.length; i++) {
    if (cur == null) return undefined
    const key = parts[i]
    if (Array.isArray(cur)) {
      // effects are addressed by id; plain arrays (mask path points) by index
      const byId = cur.find((e: { id?: string }) => e && e.id === key)
      if (byId) {
        cur = byId
        // Effects keep their numbers in `params`; other id'd items (extra masks) hold them directly.
        if (i + 1 < parts.length && parts[i + 1] !== 'params' && (cur as { params?: unknown }).params !== undefined) cur = (cur as { params?: unknown }).params
      } else cur = /^\d+$/.test(key) ? cur[Number(key)] : undefined
    } else {
      cur = (cur as Record<string, unknown>)[key]
    }
  }
  if (typeof cur === 'string' && COLOR_KEYFRAME_PATHS.has(path)) return hexToPacked(cur)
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
      const byId = cur.find((e: { id?: string }) => e && e.id === key)
      if (byId) {
        cur = byId
        if (parts[i + 1] !== 'params' && (cur as { params?: unknown }).params !== undefined) cur = (cur as { params?: unknown }).params
      } else cur = /^\d+$/.test(key) ? cur[Number(key)] : undefined
    } else {
      cur = (cur as Record<string, unknown>)[key]
    }
  }
  if (cur == null || typeof cur !== 'object') return false
  const last = parts[parts.length - 1]
  if (typeof (cur as Record<string, unknown>)[last] === 'string' && COLOR_KEYFRAME_PATHS.has(path)) {
    ;(cur as Record<string, string>)[last] = packedToHex(value)
    return true
  }
  if (typeof (cur as Record<string, unknown>)[last] !== 'number') return false
  ;(cur as Record<string, number>)[last] = value
  return true
}

/** Value of a numeric clip property at clip-local time, honoring keyframes. */
export function evaluateProperty(clip: Clip, path: string, localTime: Micros): number | undefined {
  const keys = clip.keyframes[path]
  if (keys && keys.length > 0) return COLOR_KEYFRAME_PATHS.has(path) ? interpolateColorKeys(keys, localTime) : interpolateKeyframes(keys, localTime)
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
 * After keys were cut out of `orig` (and shifted by -offset), give every
 * output segment that lies inside an original custom-curve segment the exact
 * piece of that curve, so the motion looks the same as before the cut.
 */
function keepBezierShapes(orig: readonly Keyframe[], out: Keyframe[], offset: Micros): void {
  for (let i = 0; i < out.length; i++) {
    const k = out[i]
    const t0 = k.time + offset
    let seg = -1
    for (let j = 0; j < orig.length - 1; j++) if (orig[j].time <= t0 && t0 < orig[j + 1].time) seg = j
    if (seg < 0) {
      // At/after the last original key: copy its curve settings so a later key keeps the feel.
      const src = orig.filter((o) => o.time <= t0).pop()
      if (src?.easing === 'bezier')
        out[i] = {
          ...k,
          easing: 'bezier',
          bezier: src.bezier && ([...src.bezier] as Keyframe['bezier'])
        }
      continue
    }
    const a = orig[seg]
    const b = orig[seg + 1]
    if (a.easing !== 'bezier') continue
    const next = out[i + 1]
    const t1 = next ? Math.min(next.time + offset, b.time) : b.time
    const span = b.time - a.time
    const handles = a.bezier && isValidHandles(a.bezier) ? a.bezier : null
    if (!handles) {
      out[i] = { ...k, easing: 'linear', bezier: undefined }
      continue
    }
    if (t0 === a.time && t1 === b.time) {
      out[i] = {
        ...k,
        easing: 'bezier',
        bezier: [...handles] as Keyframe['bezier']
      }
      continue
    }
    const piece = bezierPiece(handles, (t0 - a.time) / span, (t1 - a.time) / span)
    out[i] = piece ? { ...k, easing: 'bezier', bezier: piece } : { ...k, easing: 'linear', bezier: undefined }
  }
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
    if (!inside.some((k) => k.time === 0))
      inside.unshift({
        id: createId('kf'),
        time: 0,
        value: startVal,
        easing: segEasing
      })
    const lastEasing = keys.filter((k) => k.time <= to).pop()?.easing ?? 'linear'
    if (!inside.some((k) => k.time === to - from))
      inside.push({
        id: createId('kf'),
        time: to - from,
        value: endVal,
        easing: lastEasing
      })
    keepBezierShapes(keys, inside, from)
    out[path] = inside
  }
  return out
}

// ---------------------------------------------------------------------------
// Editing helpers (used by core/timeline/keyframeOps.ts, the properties panel
// keyframe buttons, the timeline keyframe lane and motion tracking).
// ---------------------------------------------------------------------------

/** Keys within this distance (µs) of a time count as "at" that time. Half a frame at 60 fps. */
export const KEYFRAME_TIME_TOLERANCE: Micros = 8000

/** The keyframe of `keys` at `time` (± tolerance), if any. */
export function keyframeAt(keys: readonly Keyframe[] | undefined, time: Micros, tolerance: Micros = KEYFRAME_TIME_TOLERANCE): Keyframe | undefined {
  if (!keys) return undefined
  let best: Keyframe | undefined
  for (const k of keys) {
    const d = Math.abs(k.time - time)
    if (d <= tolerance && (!best || d < Math.abs(best.time - time))) best = k
  }
  return best
}

/** Nearest keyframe time strictly before / after `time` across `paths` (for prev/next navigation). */
export function adjacentKeyframeTime(map: KeyframeMap, paths: readonly string[], time: Micros, dir: -1 | 1, tolerance: Micros = 500): Micros | undefined {
  let best: Micros | undefined
  for (const p of paths) {
    for (const k of map[p] ?? []) {
      if (dir < 0 ? k.time < time - tolerance : k.time > time + tolerance) {
        if (best === undefined || (dir < 0 ? k.time > best : k.time < best)) best = k.time
      }
    }
  }
  return best
}

/**
 * Replace the keys of `path` inside the clip-local window [from, to] with
 * `samples` (e.g. motion-tracking results), keeping keys outside the window.
 * Samples outside the window are ignored. Mutates `map`.
 */
export function replaceKeyframeRange(map: KeyframeMap, path: string, from: Micros, to: Micros, samples: readonly { time: Micros; value: number }[], easing: Easing = 'linear'): void {
  const kept = (map[path] ?? []).filter((k) => k.time < from || k.time > to)
  const added: Keyframe[] = samples
    .filter((s) => s.time >= from && s.time <= to && Number.isFinite(s.value))
    .map((s) => ({
      id: createId('kf'),
      time: Math.round(s.time),
      value: s.value,
      easing
    }))
  const all = [...kept, ...added].sort((a, b) => a.time - b.time)
  if (all.length) map[path] = all
  else delete map[path]
}

/** One column of keyframes on the timeline: every key of the clip at (about) the same time. */
export interface KeyframeColumn {
  time: Micros
  refs: { path: string; id: string }[]
}

/** Group a clip's keyframes by time (within `tolerance`), sorted. Used to draw diamonds on timeline clips. */
export function keyframeColumns(map: KeyframeMap, tolerance: Micros = 500): KeyframeColumn[] {
  const all: { path: string; key: Keyframe }[] = []
  for (const [path, keys] of Object.entries(map)) for (const key of keys) all.push({ path, key })
  all.sort((a, b) => a.key.time - b.key.time)
  const out: KeyframeColumn[] = []
  for (const { path, key } of all) {
    const last = out[out.length - 1]
    if (last && key.time - last.time <= tolerance) last.refs.push({ path, id: key.id })
    else out.push({ time: key.time, refs: [{ path, id: key.id }] })
  }
  return out
}
