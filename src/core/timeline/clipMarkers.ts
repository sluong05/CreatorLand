/**
 * TL-034 clip markers: markers that belong to a clip (`clip.markers`, times
 * clip-local in µs) so they stay on the same frame of the clip when it moves,
 * is copied or duplicated. Splitting gives each half the markers inside it and
 * trimming the start keeps them on their frames. Project markers
 * (`project.markers`) stay on the ruler.
 * Like every op in core/timeline, the mutators MUTATE the project / clip.
 */
import { createId } from '../model/ids'
import type { Micros } from '../model/time'
import type { Clip, Id, Marker, Project } from '../model/types'
import { TimelineError } from './operations'

/** Markers of a clip that fall inside it (clip-local times). */
export function visibleClipMarkers(c: Pick<Clip, 'duration' | 'markers'>): Marker[] {
  return (c.markers ?? []).filter((m) => m.time >= 0 && m.time <= c.duration)
}

/** Timeline times of every clip marker (inside its clip), unsorted. */
export function clipMarkerTimes(p: Pick<Project, 'clips'>): Micros[] {
  const out: Micros[] = []
  for (const c of Object.values(p.clips)) for (const m of visibleClipMarkers(c)) out.push(c.start + m.time)
  return out
}

/** Add a marker to clip `id` at timeline time `t` (must be inside the clip). Returns it. */
export function addClipMarker(p: Project, id: Id, t: Micros, label = '', color = '#f5a524'): Marker {
  const c = p.clips[id]
  if (!c) throw new TimelineError('Clip not found')
  const local = Math.round(t - c.start)
  if (local < 0 || local > c.duration) throw new TimelineError('Put the playhead inside the clip to mark it')
  const list = (c.markers ??= [])
  const same = list.find((m) => m.time === local)
  if (same) {
    same.color = color
    if (label) same.label = label
    return same
  }
  const m: Marker = { id: createId('mrk'), time: local, label, color }
  list.push(m)
  list.sort((a, b) => a.time - b.time)
  return m
}

export function removeClipMarker(p: Project, clipId: Id, markerId: Id): void {
  const c = p.clips[clipId]
  if (!c?.markers) return
  c.markers = c.markers.filter((m) => m.id !== markerId)
  if (!c.markers.length) delete c.markers
}

export function clearClipMarkers(p: Project, ids: readonly Id[]): number {
  let n = 0
  for (const id of ids) {
    const c = p.clips[id]
    if (c?.markers?.length) {
      n += c.markers.length
      delete c.markers
    }
  }
  return n
}

/** After a split at clip-local `offset`: the left half keeps markers before it, the right half gets the rest (re-based). */
export function splitClipMarkers(left: Clip, right: Clip, offset: Micros): void {
  const all = left.markers
  if (!all?.length) return
  const l = all.filter((m) => m.time < offset)
  const r = all.filter((m) => m.time >= offset).map((m) => ({ ...m, id: createId('mrk'), time: m.time - offset }))
  if (l.length) left.markers = l
  else delete left.markers
  if (r.length) right.markers = r
  else delete right.markers
}

/** The clip's start moved by `delta` with its content fixed in time (trim start): keep markers on their frames. */
export function shiftClipMarkers(c: Clip, delta: Micros): void {
  if (!c.markers?.length || !delta) return
  for (const m of c.markers) m.time -= delta
}
