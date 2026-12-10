/**
 * Keyframe editing operations. Like operations.ts, every function mutates a
 * project draft (run inside `editorStore.apply`) and throws TimelineError on
 * invalid input, so each edit is one atomic undo step.
 *
 * Keyframe times are clip-local µs in [0, clip.duration]. When the last key of
 * a property is removed, the property's static value is set to the value the
 * animation had at that moment, so removing a keyframe never makes the layer
 * jump somewhere unexpected.
 */
import { bezierPiece, clampHandles, easingAsBezier } from '../animation/bezier'
import { createId } from '../model/ids'
import { createColorGrade } from '../effects/colorGrade'
import { evaluateProperty, getPath, keyframeAt, setPath, KEYFRAME_TIME_TOLERANCE } from '../model/keyframes'
import { getTrack } from '../model/queries'
import type { Micros } from '../model/time'
import type { BezierHandles, Clip, Easing, Id, Keyframe, Project } from '../model/types'
import { TimelineError } from './operations'

export interface KeyframeRef {
  path: string
  id: Id
}

export const EASINGS: { id: Easing; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'ease-in', label: 'Ease in' },
  { id: 'ease-out', label: 'Ease out' },
  { id: 'ease-in-out', label: 'Ease in-out' },
  { id: 'hold', label: 'Hold' },
  { id: 'bezier', label: 'Custom curve' }
]

function editableClip(p: Project, clipId: Id): Clip {
  const c = p.clips[clipId]
  if (!c) throw new TimelineError('Clip not found')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  return c
}

function requirePath(c: Clip, path: string): void {
  // Clips from projects saved before the color tools have no grade yet.
  if (path.startsWith('visual.color.') && 'visual' in c && !c.visual.color) c.visual.color = createColorGrade()
  if (path === 'visual.transform.straighten' && 'visual' in c && typeof c.visual.transform.straighten !== 'number') c.visual.transform.straighten = 0
  if (path.startsWith('visual.color.wheels.offset.') && 'visual' in c && c.visual.color) c.visual.color.wheels.offset ??= { x: 0, y: 0, luma: 0 }
  if (getPath(c, path) === undefined) throw new TimelineError(`"${path}" cannot be animated on this clip`)
}

function clampLocal(c: Clip, t: Micros): Micros {
  return Math.max(0, Math.min(c.duration, Math.round(t)))
}

function sortKeys(list: Keyframe[]): void {
  list.sort((a, b) => a.time - b.time)
}

/** Remove a path's keys; the static value becomes the animated value at `local`. */
function dropAnimation(c: Clip, path: string, local: Micros): void {
  const v = evaluateProperty(c, path, local)
  delete c.keyframes[path]
  if (v !== undefined) setPath(c, path, v)
}

/**
 * Add (or update) keyframes at clip-local `local` for each path, holding the
 * property's current value there, or `values[path]` when given. Returns the keys.
 */
export function addKeyframes(p: Project, clipId: Id, paths: readonly string[], local: Micros, opts: { values?: Record<string, number>; easing?: Easing } = {}): Keyframe[] {
  const c = editableClip(p, clipId)
  const t = clampLocal(c, local)
  const out: Keyframe[] = []
  for (const path of paths) {
    requirePath(c, path)
    const value = opts.values?.[path] ?? evaluateProperty(c, path, t)!
    const list = (c.keyframes[path] ??= [])
    const existing = keyframeAt(list, t)
    if (existing) {
      existing.value = value
      if (opts.easing) existing.easing = opts.easing
      out.push(existing)
      continue
    }
    // New keys inherit the easing of the segment they split, so inserting a key keeps the feel of the curve.
    const before = list.filter((k) => k.time < t).pop()
    const after = list.find((k) => k.time > t)
    const key: Keyframe = {
      id: createId('kf'),
      time: t,
      value,
      easing: opts.easing ?? before?.easing ?? 'linear'
    }
    if (key.easing === 'bezier') key.bezier = opts.easing === 'bezier' ? undefined : before?.bezier && ([...before.bezier] as BezierHandles)
    // A key dropped onto a custom curve without changing the value splits the curve exactly: the motion stays the same.
    if (!opts.easing && before?.easing === 'bezier' && before.bezier && after && opts.values?.[path] === undefined) {
      const p0 = (t - before.time) / (after.time - before.time)
      const left = bezierPiece(before.bezier, 0, p0)
      const right = bezierPiece(before.bezier, p0, 1)
      if (left && right) {
        before.bezier = left
        key.bezier = right
      }
    }
    if (key.easing === 'bezier' && !key.bezier) key.bezier = easingAsBezier('bezier')
    list.push(key)
    sortKeys(list)
    out.push(key)
  }
  return out
}

/**
 * The keyframe diamond: if every path has a key at `local`, remove those keys;
 * otherwise add keys at `local` for every path. Returns true when keys were added.
 */
export function toggleKeyframes(p: Project, clipId: Id, paths: readonly string[], local: Micros): boolean {
  const c = editableClip(p, clipId)
  const t = clampLocal(c, local)
  const allKeyed = paths.every((path) => keyframeAt(c.keyframes[path], t))
  if (!allKeyed) {
    addKeyframes(p, clipId, paths, t)
    return true
  }
  removeKeyframes(
    p,
    clipId,
    paths.map((path) => ({ path, id: keyframeAt(c.keyframes[path], t)!.id })),
    t
  )
  return false
}

/** Delete keys. `local` (default: the removed key's time) is where a fully removed animation is frozen. */
export function removeKeyframes(p: Project, clipId: Id, refs: readonly KeyframeRef[], local?: Micros): void {
  const c = editableClip(p, clipId)
  for (const { path, id } of refs) {
    const list = c.keyframes[path]
    const i = list?.findIndex((k) => k.id === id) ?? -1
    if (!list || i < 0) continue
    if (list.length === 1) {
      dropAnimation(c, path, local ?? list[0].time)
      continue
    }
    list.splice(i, 1)
  }
}

/** Remove all animation of `paths`, keeping the value shown at `local`. */
export function clearKeyframes(p: Project, clipId: Id, paths: readonly string[], local: Micros): void {
  const c = editableClip(p, clipId)
  for (const path of paths) if (c.keyframes[path]) dropAnimation(c, path, clampLocal(c, local))
}

/**
 * Shift keys in time by `delta` µs, clamped to the clip, all by the same amount
 * (so a dragged group keeps its spacing). A moved key landing on another key of
 * the same property replaces it.
 */
export function moveKeyframes(p: Project, clipId: Id, refs: readonly KeyframeRef[], delta: Micros): void {
  const c = editableClip(p, clipId)
  const moving: { path: string; key: Keyframe }[] = []
  for (const { path, id } of refs) {
    const key = c.keyframes[path]?.find((k) => k.id === id)
    if (key) moving.push({ path, key })
  }
  if (!moving.length) return
  const minT = Math.min(...moving.map((m) => m.key.time))
  const maxT = Math.max(...moving.map((m) => m.key.time))
  const d = Math.max(-minT, Math.min(c.duration - maxT, Math.round(delta)))
  if (d === 0) return
  const movingIds = new Set(moving.map((m) => m.key.id))
  for (const m of moving) m.key.time += d
  for (const path of new Set(moving.map((m) => m.path))) {
    const list = c.keyframes[path]
    const movedTimes = list.filter((k) => movingIds.has(k.id)).map((k) => k.time)
    c.keyframes[path] = list.filter((k) => movingIds.has(k.id) || !movedTimes.some((t) => Math.abs(t - k.time) <= KEYFRAME_TIME_TOLERANCE))
    sortKeys(c.keyframes[path])
  }
}

/**
 * Set the interpolation used from each referenced key to the next one.
 * Switching to 'bezier' starts from the curve closest to the current easing.
 */
export function setKeyframeEasing(p: Project, clipId: Id, refs: readonly KeyframeRef[], easing: Easing): void {
  const c = editableClip(p, clipId)
  for (const { path, id } of refs) {
    const key = c.keyframes[path]?.find((k) => k.id === id)
    if (!key) continue
    if (easing === 'bezier' && key.easing !== 'bezier') key.bezier = easingAsBezier(key.easing, key.bezier)
    key.easing = easing
  }
}

/** Give each referenced key a custom curve (graph editor). Handles are clamped to the editable range. */
export function setKeyframeCurve(p: Project, clipId: Id, refs: readonly KeyframeRef[], handles: readonly number[]): void {
  if (handles.length !== 4 || !handles.every(Number.isFinite)) throw new TimelineError('Invalid curve')
  const c = editableClip(p, clipId)
  const h = clampHandles(handles)
  for (const { path, id } of refs) {
    const key = c.keyframes[path]?.find((k) => k.id === id)
    if (!key) continue
    key.easing = 'bezier'
    key.bezier = [...h] as BezierHandles
  }
}

/** Edit one key's value and/or time. */
export function updateKeyframe(p: Project, clipId: Id, ref: KeyframeRef, patch: { value?: number; time?: Micros }): void {
  const c = editableClip(p, clipId)
  const key = c.keyframes[ref.path]?.find((k) => k.id === ref.id)
  if (!key) throw new TimelineError('Keyframe not found')
  if (patch.value !== undefined) {
    if (!Number.isFinite(patch.value)) throw new TimelineError('Invalid keyframe value')
    key.value = patch.value
  }
  if (patch.time !== undefined) moveKeyframes(p, clipId, [ref], clampLocal(c, patch.time) - key.time)
}

/** Every keyframe of the clip at about clip-local time `local` (one timeline "column"). */
export function keyframesAtTime(c: Clip, local: Micros, tolerance = 500): KeyframeRef[] {
  const out: KeyframeRef[] = []
  for (const [path, keys] of Object.entries(c.keyframes)) for (const k of keys) if (Math.abs(k.time - local) <= tolerance) out.push({ path, id: k.id })
  return out
}
