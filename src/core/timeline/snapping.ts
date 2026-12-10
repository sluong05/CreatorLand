/** Snap-point collection for timeline drags (clip edges, markers, playhead). */
import { visibleClipMarkers } from './clipMarkers'
import { clipEnd } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, Project } from '../model/types'
import { projectBeats } from '../beats/beatOps'

export interface SnapOptions {
  playhead?: Micros
  /** Clips being dragged (their own edges are not snap targets). */
  exclude?: ReadonlySet<Id>
  includeMarkers?: boolean
  /** Snap to detected music beats (default true). */
  includeBeats?: boolean
}

export function collectSnapPoints(p: Project, opts: SnapOptions = {}): Micros[] {
  const pts = new Set<Micros>([0])
  for (const c of Object.values(p.clips)) {
    if (opts.exclude?.has(c.id)) continue
    pts.add(c.start)
    pts.add(clipEnd(c))
  }
  if (opts.includeMarkers !== false) for (const m of p.markers) pts.add(m.time)
  if (opts.includeMarkers !== false) for (const c of Object.values(p.clips)) if (!opts.exclude?.has(c.id)) for (const m of visibleClipMarkers(c)) pts.add(c.start + m.time)
  if (opts.includeBeats !== false) for (const b of projectBeats(p)) pts.add(b.t)
  if (opts.playhead !== undefined) pts.add(opts.playhead)
  return [...pts].sort((a, b) => a - b)
}

/**
 * Snap any of `edges` (e.g. a dragged clip's start and end) to the nearest
 * point within `threshold`. Returns the delta to apply (0 if nothing in range)
 * and the point snapped to, for drawing a guide line.
 */
export function snapEdges(edges: readonly Micros[], points: readonly Micros[], threshold: Micros): { delta: Micros; point: Micros | null } {
  let best: { delta: Micros; point: Micros | null } = { delta: 0, point: null }
  let bestDist = threshold + 1
  for (const e of edges) {
    for (const pt of points) {
      const d = Math.abs(pt - e)
      if (d <= threshold && d < bestDist) {
        bestDist = d
        best = { delta: pt - e, point: pt }
      }
    }
  }
  return best
}
