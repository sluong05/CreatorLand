/**
 * Edits relative to the playhead and to empty space:
 *  - Delete left / Delete right (Q / W): trim a clip from its start up to the
 *    playhead, or from the playhead to its end, in one step.
 *  - Gaps: find the empty span between clips on a track (for gap selection;
 *    `closeGap` in operations.ts removes it).
 *
 * Like every op in core/timeline, these MUTATE the project.
 */
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, Id, Project } from '../model/types'
import { MIN_CLIP_DURATION, trimClipEnd, trimClipStart } from './operations'
import { mainTrack } from './rippleInsert'

export type TrimSide = 'left' | 'right'

const strictlyInside = (c: Clip, t: Micros) => c.start + MIN_CLIP_DURATION <= t && t <= clipEnd(c) - MIN_CLIP_DURATION

/**
 * Which clips Delete left/right acts on at time `t`: the selected clips that
 * the playhead is inside; with nothing selected, the clip under the playhead
 * on `preferTrackId` (the selected track), else on the main track, else on
 * the topmost unlocked track that has one. Empty when nothing qualifies
 * (e.g. the selection is not under the playhead).
 */
export function trimTargets(p: Project, t: Micros, selected: readonly Id[], preferTrackId?: Id | null): Id[] {
  const unlocked = (c: Clip) => !getTrack(p, c.trackId)?.locked
  if (selected.length) return selected.filter((id) => p.clips[id] && unlocked(p.clips[id]) && strictlyInside(p.clips[id], t))
  const under = (trackId: Id) => {
    if (getTrack(p, trackId)?.locked) return undefined
    return clipsOnTrack(p, trackId).find((c) => strictlyInside(c, t))
  }
  const order = [preferTrackId, mainTrack(p)?.id, ...p.tracks.map((tr) => tr.id)]
  for (const id of order) {
    if (!id) continue
    const c = under(id)
    if (c) return [c.id]
  }
  return []
}

/**
 * Trim each clip in `ids` that the playhead `t` is inside: 'left' removes
 * [start, t), 'right' removes [t, end). With ripple (per clip when a
 * function), the clip stays where it starts and later clips on its track
 * move left to close the gap; without, the removed part becomes a gap.
 * Returns the ids actually trimmed.
 */
export function trimToPlayhead(p: Project, ids: readonly Id[], t: Micros, side: TrimSide, opts: { ripple?: boolean | ((c: Clip) => boolean) } = {}): Id[] {
  const out: Id[] = []
  // Later clips first, so a ripple never shifts a clip we have yet to trim.
  const clips = ids
    .map((id) => p.clips[id])
    .filter((c): c is Clip => !!c && strictlyInside(c, t))
    .sort((a, b) => b.start - a.start)
  for (const c of clips) {
    const ripple = typeof opts.ripple === 'function' ? opts.ripple(c) : !!opts.ripple
    if (side === 'left') trimClipStart(p, c.id, t, { ripple })
    else trimClipEnd(p, c.id, t, { ripple })
    out.push(c.id)
  }
  return out
}

/** The empty span on `trackId` that contains `t` and has a clip after it, or null. */
export function gapAt(p: Project, trackId: Id, t: Micros): { start: Micros; end: Micros } | null {
  const clips = clipsOnTrack(p, trackId)
  if (clips.some((c) => c.start <= t && t < clipEnd(c))) return null
  let start: Micros = 0
  for (const c of clips) if (clipEnd(c) <= t) start = Math.max(start, clipEnd(c))
  const next = clips.find((c) => c.start > t)
  if (!next || next.start <= start) return null
  return { start, end: next.start }
}
