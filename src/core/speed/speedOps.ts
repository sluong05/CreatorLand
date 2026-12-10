/**
 * Timeline operations for speed curves. Pure functions on an immer draft,
 * throwing TimelineError-compatible errors like core/timeline/operations.ts.
 */
import { sliceKeyframes } from '../model/keyframes'
import { clipsOnTrack, getTrack, isMediaClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, MediaClip, Project, SpeedCurve, SpeedPoint } from '../model/types'
import { curvedDuration, normalizeCurve, subCurve } from './speedCurve'

const MIN_DURATION = 1000

/**
 * Keep only clip-local range [localStart, localEnd) of a curved clip: moves
 * sourceIn, resamples the curve, and sets duration and average speed so that
 * duration × speed is the new source span. Keyframes are left to the caller.
 */
export function retimeCurvedClip(c: MediaClip, localStart: Micros, localEnd: Micros): void {
  if (!c.speedCurve || c.duration <= 0) return
  const D = c.duration
  const { srcStart, span, curve } = subCurve(c, localStart / D, localEnd / D)
  const oldSpan = D * c.speed
  const newDuration = Math.max(MIN_DURATION, Math.round(localEnd - localStart))
  // Reversed clips play the span backwards: the start of the timeline range is the END of the source range.
  if (c.reverse) c.sourceIn = Math.max(0, Math.round(c.sourceIn + oldSpan - srcStart - span))
  else c.sourceIn = Math.max(0, Math.round(c.sourceIn + srcStart))
  c.duration = newDuration
  c.speed = span / newDuration
  c.speedCurve = curve
}

/**
 * Apply (or replace) a speed curve on a video/audio clip. The source span is
 * kept, the timeline duration becomes span / mean speed. If the clip would run
 * into the next clip on its track, the error asks the user to make room.
 */
export function setSpeedCurve(p: Project, id: Id, points: readonly SpeedPoint[], preset = 'custom'): void {
  const c = p.clips[id]
  if (!c) throw new Error(`Clip ${id} not found`)
  if (!isMediaClip(c)) throw new Error('Only video and audio clips can have a speed curve')
  if (c.type === 'video' && c.freezeFrame) throw new Error('Freeze frames have no speed')
  if (getTrack(p, c.trackId)?.locked) throw new Error('Track is locked')
  const span = c.duration * c.speed
  const curve: SpeedCurve = { preset, points: normalizeCurve(points) }
  const duration = curvedDuration(span, curve)
  const next = clipsOnTrack(p, c.trackId).find((o) => o.id !== c.id && o.start >= c.start)
  if (next && c.start + duration > next.start)
    throw new Error('Not enough room after this clip for the slower speed. Move the next clip first.')
  if (Object.keys(c.keyframes).length) c.keyframes = sliceKeyframes(c.keyframes, 0, duration)
  c.duration = duration
  c.speed = span / duration
  c.speedCurve = curve
  pruneDanglingTransitions(p)
}

/** Remove a speed curve, returning to a constant speed of 1× over the same source span (room permitting). */
export function clearSpeedCurve(p: Project, id: Id): void {
  const c = p.clips[id]
  if (!c || !isMediaClip(c) || !c.speedCurve) return
  const span = c.duration * c.speed
  const next = clipsOnTrack(p, c.trackId).find((o) => o.id !== c.id && o.start >= c.start)
  const room = next ? next.start - c.start : Number.MAX_SAFE_INTEGER
  const duration = Math.max(MIN_DURATION, Math.min(Math.round(span), room))
  c.speedCurve = null
  c.speed = span / duration
  if (Object.keys(c.keyframes).length) c.keyframes = sliceKeyframes(c.keyframes, 0, duration)
  c.duration = duration
  pruneDanglingTransitions(p)
}

function pruneDanglingTransitions(p: Project): void {
  for (const [id, tr] of Object.entries(p.transitions)) {
    const a = p.clips[tr.fromClipId]
    const b = p.clips[tr.toClipId]
    if (!a || !b || a.start + a.duration !== b.start) delete p.transitions[id]
  }
}

/**
 * Play clips backwards (or forwards again). Video clips take their separated
 * audio along when that audio still lines up with them (same start, length,
 * source range and speed), so picture and sound stay in sync. Freeze frames
 * and clips without speed are skipped. Returns how many clips changed.
 */
export function setClipsReverse(p: Project, ids: readonly Id[], reverse: boolean): number {
  const targets = new Set<Id>()
  for (const id of ids) {
    const c = p.clips[id]
    if (!c || !isMediaClip(c) || (c.type === 'video' && c.freezeFrame)) continue
    targets.add(c.id)
    if (c.type !== 'video') continue
    for (const a of Object.values(p.clips)) {
      if (a.type !== 'audio' || a.linkedClipId !== c.id) continue
      if (a.start === c.start && a.duration === c.duration && a.sourceIn === c.sourceIn && Math.abs(a.speed - c.speed) < 1e-9 && a.reverse === c.reverse) targets.add(a.id)
    }
  }
  if (!targets.size) throw new Error('Select a video or audio clip to reverse')
  let n = 0
  for (const id of targets) {
    const c = p.clips[id] as MediaClip
    if (getTrack(p, c.trackId)?.locked) throw new Error('Track is locked')
    if (c.reverse === reverse) continue
    c.reverse = reverse
    n++
  }
  return n
}

/** Constant speed range offered in the Speed panel. */
export const MIN_CLIP_SPEED = 0.1
export const MAX_CLIP_SPEED = 100

/**
 * Constant speed that makes a clip last `durationUs` on the timeline while
 * showing the same source span (clamped to the speed range). NaN-safe.
 */
export function speedForDuration(clip: Pick<MediaClip, 'duration' | 'speed'>, durationUs: number): number {
  const span = clip.duration * clip.speed
  if (!(durationUs > 0) || !(span > 0)) return Math.min(MAX_CLIP_SPEED, Math.max(MIN_CLIP_SPEED, clip.speed || 1))
  return Math.min(MAX_CLIP_SPEED, Math.max(MIN_CLIP_SPEED, span / durationUs))
}
