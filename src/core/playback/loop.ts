/**
 * Loop playback (UI-019): where forward playback ends and where it restarts.
 *
 * With loop off, playback stops at the project end (or at `stopAt`, "Play
 * In/Out range"). With loop on it plays the In/Out range over and over when
 * one is set, else the whole timeline: reaching the region's end jumps back to
 * its start and keeps playing. Started past the range's Out point, playback
 * runs to the end of the timeline first, then restarts at the range's In.
 */
import type { Micros } from '../model/time'

export interface LoopRegion {
  in: Micros
  out: Micros
}

export interface PlaybackBoundary {
  /** Clock time at which forward playback reaches its end. */
  end: Micros
  /** Where to continue from at `end` (loop on), or null to stop. */
  restart: Micros | null
}

/** Shortest region worth looping (shorter = stop instead of spinning every frame). */
export const MIN_LOOP_US = 50_000

/**
 * `prev` is the last time playback showed (to tell whether it is inside the
 * range); `range` the project's In/Out range or null.
 */
export function playbackBoundary(opts: { duration: Micros; range: LoopRegion | null; loop: boolean; stopAt: Micros | null; prev: Micros }): PlaybackBoundary {
  const { duration, range, loop, stopAt, prev } = opts
  const stopEnd = Math.min(duration, stopAt ?? Infinity)
  if (!loop || !(duration > 0)) return { end: stopEnd, restart: null }
  const r = range && range.out - range.in >= MIN_LOOP_US && range.in < duration ? { in: Math.max(0, range.in), out: Math.min(duration, range.out) } : null
  const region = r && r.out - r.in >= MIN_LOOP_US ? r : { in: 0, out: duration }
  if (region.out - region.in < MIN_LOOP_US) return { end: stopEnd, restart: null }
  // Inside (or before) the range: loop at its Out. Past it: finish the timeline, then go back to In.
  const end = prev < region.out ? region.out : duration
  return { end, restart: region.in }
}
