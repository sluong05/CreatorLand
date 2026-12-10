/**
 * Where a library item dragged onto the timeline lands (pure; the renderer
 * turns pointer coordinates into a time and a track first):
 *  - a transition goes on the cut nearest the pointer (core/timeline/transitions.ts nearestCut);
 *  - an effect or filter goes on the visual clip under the pointer;
 *  - a sticker or text goes at the drop time, on the track under the pointer
 *    when that track takes it and is free there, else on a suitable track.
 */
import type { Micros } from '../model/time'
import type { Clip, Id, Project } from '../model/types'
import { clipEnd, getTrack, isRangeFree, trackAcceptsClip } from '../model/queries'
import { findOverlayTrack } from '../effects/operations'
import { mainTrack } from './rippleInsert'
import { findOrCreateTrackFor } from './operations'

/** The visual clip (not audio) on `trackId` that covers time `t`, if any. */
export function visualClipAt(p: Project, trackId: Id | null | undefined, t: Micros): Clip | null {
  if (!trackId) return null
  const track = getTrack(p, trackId)
  if (!track || track.locked) return null
  for (const c of Object.values(p.clips)) {
    if (c.trackId !== trackId || c.type === 'audio') continue
    if (c.start <= t && t < clipEnd(c)) return c
  }
  return null
}

/**
 * Track for a sticker (an overlay picture) dropped at [start, start+duration):
 * the dropped-on video track if it is free there (never the main track, so
 * stickers stay over the footage), else the first free overlay track.
 */
export function stickerTrackForDrop(p: Project, start: Micros, duration: Micros, preferTrackId?: Id | null): Id {
  const t = preferTrackId ? getTrack(p, preferTrackId) : undefined
  if (t && t.kind === 'video' && !t.locked && !t.adjustment && t.id !== mainTrack(p)?.id && isRangeFree(p, t.id, start, duration)) return t.id
  return findOverlayTrack(p, start, duration)
}

/** Track for a text clip dropped at [start, start+duration): the dropped-on track when it fits, else any free text track (or a new one). */
export function textTrackForDrop(p: Project, start: Micros, duration: Micros, preferTrackId?: Id | null): Id {
  const t = preferTrackId ? getTrack(p, preferTrackId) : undefined
  const ok = t && t.kind === 'text' && !t.subtitles && trackAcceptsClip(t.kind, 'text')
  return findOrCreateTrackFor(p, 'text', start, duration, ok ? t.id : undefined).id
}
