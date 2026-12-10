/**
 * Clip length edits (stream 3A):
 *  - `setClipDuration` (VE-041): the Duration field in Properties. Trims the
 *    clip's end to the typed length; in ripple mode later clips on the track
 *    follow the new end.
 *  - `retimeToDuration` (VE-044): "speed by drag". ⌥-dragging a clip edge keeps
 *    the same source span and changes the speed so it fits the new length
 *    (10 s → 5 s = 2×). Dragging the left edge keeps the right edge fixed.
 *
 * Like every op in core/timeline, these MUTATE the project (run inside apply).
 */
import { sliceKeyframes } from '../model/keyframes'
import { clipEnd, clipsOnTrack, getTrack, isTimedClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, Project } from '../model/types'
import { MAX_CLIP_SPEED, MIN_CLIP_SPEED } from '../speed/speedOps'
import { MIN_CLIP_DURATION, TimelineError, pruneTransitions, trimClipEnd } from './operations'

/** Set a clip's timeline length by moving its end (ripple: later clips on the track follow). Returns the new length. */
export function setClipDuration(p: Project, id: Id, duration: Micros, opts: { ripple?: boolean } = {}): Micros {
  const c = p.clips[id]
  if (!c) throw new TimelineError('Clip not found')
  if (!(duration > 0) || !Number.isFinite(duration)) throw new TimelineError('The duration must be longer than 0')
  trimClipEnd(p, id, c.start + Math.round(duration), { ripple: opts.ripple })
  return p.clips[id].duration
}

/** Whether `retimeToDuration` can change this clip's speed (constant-speed video/audio/compound clips). */
export function canRetimeByDrag(p: Project, id: Id): boolean {
  const c = p.clips[id]
  if (!c || !isTimedClip(c)) return false
  if (c.type === 'video' && c.freezeFrame) return false
  if (c.type !== 'compound' && c.speedCurve) return false
  return !getTrack(p, c.trackId)?.locked
}

export interface RetimeBase {
  /** Length and speed when the gesture started (the source span is kept). */
  duration: Micros
  speed: number
  /** End of the clip when the gesture started (kept fixed when `fromStart`). */
  end: Micros
}

/**
 * Change a clip's speed so it lasts `wanted` µs, keeping the source span of
 * `base`. `fromStart` (left edge) keeps the end fixed and moves the start;
 * otherwise the start stays and the end moves. Without `ripple` the clip
 * cannot grow into its neighbours; with it, later clips on the track follow
 * the end. The length is clamped to the speed range. Returns the new speed.
 */
export function retimeToDuration(p: Project, id: Id, base: RetimeBase, wanted: Micros, opts: { ripple?: boolean; fromStart?: boolean } = {}): number {
  const c = p.clips[id]
  if (!c || !isTimedClip(c)) throw new TimelineError('Only video, audio and compound clips have a speed')
  if (!canRetimeByDrag(p, id)) throw new TimelineError(c.type !== 'compound' && 'speedCurve' in c && c.speedCurve ? 'Clips with a speed curve change speed in the Speed panel' : 'This clip cannot change speed')
  const span = base.duration * base.speed
  if (!(span > 0)) throw new TimelineError('This clip cannot change speed')
  let dur = Math.round(wanted)
  dur = Math.max(dur, Math.ceil(span / MAX_CLIP_SPEED), MIN_CLIP_DURATION)
  dur = Math.min(dur, Math.floor(span / MIN_CLIP_SPEED))
  const others = clipsOnTrack(p, c.trackId).filter((o) => o.id !== id)
  const oldEnd = clipEnd(c)
  if (opts.fromStart) {
    // The clip ends where it ended when the gesture started; it can't start before 0 or the previous clip.
    const end = base.end
    const prevEnd = Math.max(0, ...others.filter((o) => o.start < c.start).map(clipEnd))
    dur = Math.min(dur, end - prevEnd)
    c.start = end - dur
  } else if (!opts.ripple) {
    const next = others.find((o) => o.start >= c.start)
    if (next) dur = Math.min(dur, next.start - c.start)
  }
  dur = Math.max(MIN_CLIP_DURATION, dur)
  const oldDuration = c.duration
  c.speed = span / dur
  c.duration = dur
  if (Object.keys(c.keyframes).length) c.keyframes = sliceKeyframes(c.keyframes, 0, dur)
  if (!opts.fromStart && opts.ripple && dur !== oldDuration) {
    for (const o of others) if (o.start >= oldEnd) o.start += dur - oldDuration
  }
  pruneTransitions(p)
  return c.speed
}

/** Short display form of a speed (badges, readouts): 2×, 1.33×, 0.5×. */
export function formatSpeed(speed: number): string {
  return `${Number(speed.toFixed(2))}×`
}
