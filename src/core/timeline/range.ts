/**
 * Timeline In/Out range (`Project.range`), set with I / O and cleared with ⌥X.
 *
 * The range is the one source for range export (the export dialog defaults to
 * it), "Play range", and the shading on the ruler. It is part of the project
 * (saved, undoable). Invariant: when set, 0 <= in < out.
 *
 * Like every op in core/timeline, the setters MUTATE the project and are meant
 * to run inside `editorStore.apply`.
 */
import { projectDuration } from '../model/queries'
import type { Micros } from '../model/time'
import type { Project, TimelineRange } from '../model/types'
import { TimelineError } from './operations'

/** The project's range, or null when none is set (or the stored one is invalid). */
export function timelineRange(p: Pick<Project, 'range'>): TimelineRange | null {
  const r = p.range
  if (!r || !(r.in >= 0) || !(r.out > r.in)) return null
  return r
}

/**
 * Set the In point at `t`. An existing Out after `t` is kept; otherwise the
 * Out moves to the end of the timeline (or, past the end, one second later).
 */
export function setRangeIn(p: Project, t: Micros): TimelineRange {
  const at = Math.max(0, Math.round(t))
  const cur = timelineRange(p)
  let out = cur && cur.out > at ? cur.out : projectDuration(p)
  if (!(out > at)) out = at + 1_000_000
  p.range = { in: at, out }
  return p.range
}

/**
 * Set the Out point at `t`. An existing In before `t` is kept; otherwise the
 * In moves to 0. An Out at 0 is rejected (the range would be empty).
 */
export function setRangeOut(p: Project, t: Micros): TimelineRange {
  const at = Math.max(0, Math.round(t))
  if (at <= 0) throw new TimelineError('Move the playhead past the start to set an Out point')
  const cur = timelineRange(p)
  const inn = cur && cur.in < at ? cur.in : 0
  p.range = { in: inn, out: at }
  return p.range
}

/** Remove the range. */
export function clearRange(p: Project): void {
  p.range = null
}
