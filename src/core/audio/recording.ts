/** Voice-over recording placement (AU-033). */

/**
 * Where a recording goes so it lines up with the picture (AU-033): the
 * recorded sound reaches the file `latencyUs` after it was made, so the clip
 * starts that much earlier; if that is before 0 the head is trimmed instead.
 */
export function recordingPlacement(start: number, latencyUs: number, mediaDuration: number): { start: number; sourceIn: number } {
  const lat = Math.round(latencyUs) // negative = later (manual offset below the measured delay)
  const at = start - lat
  if (at >= 0) return { start: at, sourceIn: 0 }
  return { start: 0, sourceIn: Math.min(-at, Math.max(0, mediaDuration - 100_000)) }
}


/** How a take ends and where it is kept (AU-034). */
export type RecordStopMode = 'manual' | 'projectEnd' | 'range'

/** Pre-roll before the In point when punching in (µs). */
export const PUNCH_PREROLL = 2_000_000

export interface RecordPlan {
  /** Where the playhead starts when recording begins. */
  playFrom: number
  /** Timeline time at which recording stops by itself (null = manual stop). */
  stopAt: number | null
  /** Punch-in: only this timeline span of the take is kept. */
  keep: { in: number; out: number } | null
}

/**
 * The recording plan for a stop mode. 'range' needs an In/Out range: the
 * playhead starts `preroll` before In (not before 0), recording stops at Out
 * and only In..Out is kept. 'projectEnd' stops at the project end (manual when
 * the playhead is already there or later).
 */
export function recordPlan(mode: RecordStopMode, playhead: number, projectEnd: number, range: { in: number; out: number } | null, preroll = PUNCH_PREROLL): RecordPlan {
  if (mode === 'range' && range && range.out > range.in) {
    return { playFrom: Math.max(0, range.in - Math.max(0, preroll)), stopAt: range.out, keep: { in: range.in, out: range.out } }
  }
  if (mode === 'projectEnd' && projectEnd > playhead) return { playFrom: playhead, stopAt: projectEnd, keep: null }
  return { playFrom: playhead, stopAt: null, keep: null }
}

/**
 * Clip timing for a take: `recordingPlacement`, then (punch-in) trimmed to
 * the kept span. Returns null when nothing of the take falls inside it.
 */
export function takePlacement(start: number, latencyUs: number, mediaDuration: number, keep: { in: number; out: number } | null): { start: number; sourceIn: number; duration: number } | null {
  const at = recordingPlacement(start, latencyUs, mediaDuration)
  let s = at.start
  let srcIn = at.sourceIn
  let end = at.start + (mediaDuration - at.sourceIn)
  if (keep) {
    if (keep.in > s) {
      srcIn += keep.in - s
      s = keep.in
    }
    end = Math.min(end, keep.out)
  }
  const duration = Math.round(end - s)
  if (duration < 100_000) return keep ? null : { start: s, sourceIn: srcIn, duration: Math.max(100_000, duration) }
  return { start: Math.round(s), sourceIn: Math.round(srcIn), duration }
}
