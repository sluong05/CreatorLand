/** Timeline navigation helpers: edit points, markers, marquee hit-testing. Pure functions. */
import { clipEnd } from '../model/queries'
import { clipMarkerTimes } from './clipMarkers'
import type { Micros } from '../model/time'
import type { Id, Project } from '../model/types'

/** Sorted, de-duplicated clip boundaries (starts and ends) plus 0. */
export function editPoints(p: Project): Micros[] {
  const pts = new Set<Micros>([0])
  for (const c of Object.values(p.clips)) {
    pts.add(c.start)
    pts.add(clipEnd(c))
  }
  return [...pts].sort((a, b) => a - b)
}

/** First point strictly after `t` (or null). `points` must be sorted ascending. */
export function nextPoint(points: readonly Micros[], t: Micros): Micros | null {
  for (const x of points) if (x > t) return x
  return null
}

/** Last point strictly before `t` (or null). `points` must be sorted ascending. */
export function prevPoint(points: readonly Micros[], t: Micros): Micros | null {
  for (let i = points.length - 1; i >= 0; i--) if (points[i] < t) return points[i]
  return null
}

/** Project markers and clip markers (TL-034), sorted, de-duplicated. */
export function markerTimes(p: Project): Micros[] {
  return [...new Set([...p.markers.map((m) => m.time), ...clipMarkerTimes(p)])].sort((a, b) => a - b)
}

/**
 * Clips touched by a marquee covering time [t0, t1] and the tracks listed in
 * `trackIds` (any order of t0/t1). A clip is hit when any part of it lies in
 * the box. Clips on locked tracks are not selectable this way.
 */
export function clipsInBox(p: Project, t0: Micros, t1: Micros, trackIds: readonly Id[]): Id[] {
  const lo = Math.min(t0, t1)
  const hi = Math.max(t0, t1)
  const tracks = new Set(trackIds)
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id))
  return Object.values(p.clips)
    .filter((c) => tracks.has(c.trackId) && !locked.has(c.trackId) && c.start <= hi && clipEnd(c) >= lo)
    .sort((a, b) => a.start - b.start)
    .map((c) => c.id)
}

/**
 * Index range [first, last] (inclusive) of a start-sorted clip array that can
 * be visible in the time window [t0, t1]. Used to virtualize long tracks:
 * clips on one track never overlap, so their ends are sorted too and a binary
 * search finds the first clip ending after t0.
 */
export function visibleRange(sorted: readonly { start: Micros; duration: Micros }[], t0: Micros, t1: Micros): [number, number] {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (clipEnd(sorted[mid]) < t0) lo = mid + 1
    else hi = mid
  }
  let a = lo
  let b = sorted.length
  while (a < b) {
    const mid = (a + b) >> 1
    if (sorted[mid].start <= t1) a = mid + 1
    else b = mid
  }
  return [lo, a - 1]
}
