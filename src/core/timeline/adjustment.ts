/**
 * Adjustment layers (CapCut-style): placement and timing helpers.
 *
 * An adjustment clip affects every layer composited BELOW it, so where it goes
 * matters. New ones go on a track flagged `adjustment`, created directly above
 * the top-most track that holds footage (video/photo clips). That grades the
 * footage and any stickers on lower tracks but leaves titles and scoreboards on
 * text tracks above it untouched; dragging the track to the top grades those too.
 */
import { createAdjustmentClip, DEFAULT_TEXT_DURATION } from '../model/factories'
import { clipEnd, isRangeFree, isVisualTrackKind } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, Project, Track } from '../model/types'
import { addClip, addTrack, TimelineError } from './operations'

/** Index (tracks[] is top-first) a new adjustment track is inserted at. */
export function adjustmentTrackIndex(p: Project): number {
  const i = p.tracks.findIndex(
    (t) => isVisualTrackKind(t.kind) && !t.adjustment && Object.values(p.clips).some((c) => c.trackId === t.id && (c.type === 'video' || c.type === 'image'))
  )
  return i < 0 ? 0 : i
}

/** A free, unlocked adjustment track for [start, start+duration), or a new one above the footage. */
export function adjustmentTrackFor(p: Project, start: Micros, duration: Micros): Track {
  const free = p.tracks.find((t) => t.adjustment && !t.locked && isVisualTrackKind(t.kind) && isRangeFree(p, t.id, start, duration))
  if (free) return free
  const n = p.tracks.filter((t) => t.adjustment).length
  const track = addTrack(p, 'video', adjustmentTrackIndex(p), `Adjustment ${n + 1}`)
  track.adjustment = true
  return track
}

/** End of everything on the timeline except adjustment clips (what "whole video" means). */
export function contentEnd(p: Project): Micros {
  let end = 0
  for (const c of Object.values(p.clips)) if (c.type !== 'adjustment') end = Math.max(end, clipEnd(c))
  return end
}

/**
 * Span a new adjustment layer should cover: the selected visual clips' span
 * when there is a selection, else DEFAULT_TEXT_DURATION from `playhead`.
 */
export function adjustmentSpan(p: Project, selection: readonly Id[], playhead: Micros): { start: Micros; duration: Micros } {
  const sel = selection.map((id) => p.clips[id]).filter((c) => c && c.type !== 'audio' && c.type !== 'adjustment')
  if (sel.length) {
    const start = Math.min(...sel.map((c) => c.start))
    return { start, duration: Math.max(...sel.map((c) => clipEnd(c))) - start }
  }
  return { start: Math.max(0, playhead), duration: DEFAULT_TEXT_DURATION }
}

/** Add an adjustment layer over [start, start+duration). Returns its clip id. */
export function addAdjustmentLayer(p: Project, start: Micros, duration: Micros): Id {
  const track = adjustmentTrackFor(p, start, duration)
  return addClip(p, createAdjustmentClip({ trackId: track.id, start }, duration)).id
}

/**
 * Stretch an adjustment clip over the whole video (0 to the end of the last
 * non-adjustment clip), e.g. to grade a whole match at once. Keyframes keep
 * their clip-local times. Throws if its track is busy over that span.
 */
export function coverWholeTimeline(p: Project, clipId: Id): void {
  const c = p.clips[clipId]
  if (!c || c.type !== 'adjustment') throw new TimelineError('Select an adjustment layer')
  const end = contentEnd(p)
  if (end <= 0) throw new TimelineError('The timeline is empty')
  if (!isRangeFree(p, c.trackId, 0, end, new Set([c.id]))) throw new TimelineError('Other clips on this track are in the way')
  c.start = 0
  c.duration = end
}
