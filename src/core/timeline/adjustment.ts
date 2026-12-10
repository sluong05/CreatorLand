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
import type { AdjustmentApplyTo, AdjustmentClip, EffectType, Id, Project, Track } from '../model/types'
import { createEffect, effectDef } from '../effects/catalog'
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

/** Length of an effect / filter segment dropped on empty timeline (FX-004, FX-022). */
export const EFFECT_SEGMENT_DURATION: Micros = 2_000_000

export type SegmentLook = { kind: 'effect'; type: EffectType } | { kind: 'filter'; presetId: string; name: string; intensity?: number }

/**
 * Effect / filter as its own timeline segment (FX-004, FX-022): an adjustment
 * clip at [at, at + duration) carrying just that effect or filter, on a free
 * adjustment track (or a new one above the footage). It trims, moves, splits
 * and deletes like any clip; `applyTo` picks layers below or the main track only.
 */
export function addEffectSegment(p: Project, at: Micros, look: SegmentLook, duration: Micros = EFFECT_SEGMENT_DURATION, applyTo: AdjustmentApplyTo = 'below'): Id {
  if (!Number.isFinite(at) || !Number.isFinite(duration) || duration <= 0) throw new TimelineError('Invalid segment span')
  const start = Math.max(0, Math.round(at))
  const len = Math.round(duration)
  if (look.kind === 'effect' && !effectDef(look.type)) throw new TimelineError(`Unknown effect: ${look.type}`)
  if (look.kind === 'filter' && !look.presetId) throw new TimelineError('Pick a filter')
  const id = addAdjustmentLayer(p, start, len)
  const c = p.clips[id] as AdjustmentClip
  c.applyTo = applyTo
  if (look.kind === 'effect') {
    c.visual.effects.push(createEffect(look.type))
    c.name = effectDef(look.type)?.name ?? look.type
  } else {
    c.visual.filter = { presetId: look.presetId, intensity: Math.min(1, Math.max(0, look.intensity ?? 0.8)) }
    c.name = look.name || 'Filter'
  }
  return id
}

/** Set what an adjustment layer / effect segment applies to. */
export function setAdjustmentApplyTo(p: Project, clipIds: readonly Id[], applyTo: AdjustmentApplyTo): void {
  if (applyTo !== 'below' && applyTo !== 'main') throw new TimelineError('Invalid target')
  let n = 0
  for (const id of clipIds) {
    const c = p.clips[id]
    if (!c || c.type !== 'adjustment') continue
    c.applyTo = applyTo
    n++
  }
  if (!n) throw new TimelineError('Select an adjustment layer or effect segment')
}
