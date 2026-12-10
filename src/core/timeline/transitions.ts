/**
 * Editing transitions that already exist on the timeline: remove, change
 * style/duration, apply one style to every cut of a track, and find the cut
 * nearest a point (for drag-and-drop from the library).
 *
 * A transition is centred on its cut (half in each clip, see
 * core/composition/resolve.ts `transitionWindow`). Its length is limited by
 * the shorter of the two clips (`setTransition`), which also keeps the two
 * transitions at either end of one clip from overlapping (each takes at most
 * half of the clip).
 */
import { cleanTransitionParams } from '../effects/transitionParams'
import type { Micros } from '../model/time'
import type { Id, Project, Transition, TransitionEasing, TransitionParams, TransitionType } from '../model/types'
import { clipEnd } from '../model/queries'
import { visualCuts, type Cut } from '../effects/operations'
import { MIN_CLIP_DURATION, TimelineError, setTransition } from './operations'

/** Shortest transition the editor offers (0.1 s). */
export const MIN_TRANSITION: Micros = 100_000

function requireTransition(p: Project, id: Id): Transition {
  const t = p.transitions[id]
  if (!t) throw new TimelineError('That transition no longer exists')
  if (p.tracks.find((tr) => tr.id === t.trackId)?.locked) throw new TimelineError('Unlock the track first')
  return t
}

/** Longest duration the transition between these two clips can take. */
export function maxTransitionDuration(p: Project, fromClipId: Id, toClipId: Id): Micros {
  const a = p.clips[fromClipId]
  const b = p.clips[toClipId]
  if (!a || !b) return 0
  return Math.max(MIN_CLIP_DURATION, Math.min(a.duration, b.duration))
}

/** Clamp a wanted duration to what the transition's clips allow. */
export function clampTransitionDuration(p: Project, fromClipId: Id, toClipId: Id, wanted: Micros): Micros {
  const max = maxTransitionDuration(p, fromClipId, toClipId)
  const min = Math.min(MIN_TRANSITION, max)
  return Math.round(Math.min(max, Math.max(min, Number.isFinite(wanted) ? wanted : min)))
}

/** Delete a transition (the cut becomes a hard cut). */
export function removeTransition(p: Project, id: Id): void {
  requireTransition(p, id)
  delete p.transitions[id]
}

/** Change the style and/or duration of an existing transition. Returns the duration it got. */
export function updateTransition(p: Project, id: Id, patch: { type?: TransitionType; duration?: Micros; params?: TransitionParams | null; easing?: TransitionEasing | null }): Micros {
  const t = requireTransition(p, id)
  const a = p.clips[t.fromClipId]
  const b = p.clips[t.toClipId]
  if (!a || !b || a.trackId !== b.trackId || clipEnd(a) !== b.start) throw new TimelineError('The clips of this transition no longer touch')
  if (patch.type) t.type = patch.type
  if (patch.duration !== undefined) t.duration = clampTransitionDuration(p, t.fromClipId, t.toClipId, patch.duration)
  if (patch.params !== undefined) {
    const params = cleanTransitionParams({ ...(t.params ?? {}), ...(patch.params ?? {}) })
    if (patch.params && params) t.params = params
    else delete t.params
  }
  if (patch.easing !== undefined) {
    if (patch.easing && patch.easing !== 'linear') t.easing = patch.easing
    else delete t.easing
  }
  return t.duration
}

/** Every cut on one track that can take a transition, left to right. */
export function cutsOnTrack(p: Project, trackId: Id): Cut[] {
  return visualCuts(p)
    .filter((c) => p.clips[c.fromClipId]?.trackId === trackId)
    .sort((x, y) => x.time - y.time)
}

/**
 * Put the same transition on every cut of a track (existing ones there are
 * replaced). Returns the transition ids, one per cut. Throws when the track
 * has no cuts.
 */
export function applyTransitionToAll(p: Project, trackId: Id, type: TransitionType, duration: Micros): Id[] {
  const track = p.tracks.find((t) => t.id === trackId)
  if (!track) throw new TimelineError('Track not found')
  if (track.locked) throw new TimelineError('Unlock the track first')
  const cuts = cutsOnTrack(p, trackId)
  if (!cuts.length) throw new TimelineError('This track has no cuts between touching clips')
  return cuts.map((c) => setTransition(p, c.fromClipId, c.toClipId, type, clampTransitionDuration(p, c.fromClipId, c.toClipId, duration)))
}

/**
 * The cut nearest time `t` within `maxDistance`, on `trackId` when given
 * (else on any track). For dropping a transition where the pointer is.
 */
export function nearestCut(p: Project, t: Micros, maxDistance: Micros, trackId?: Id | null): Cut | null {
  let best: Cut | null = null
  for (const c of visualCuts(p)) {
    if (trackId && p.clips[c.fromClipId]?.trackId !== trackId) continue
    if (p.tracks.find((tr) => tr.id === p.clips[c.fromClipId]?.trackId)?.locked) continue
    const d = Math.abs(c.time - t)
    if (d <= maxDistance && (!best || d < Math.abs(best.time - t))) best = c
  }
  return best
}

/** The transition at a cut, if there is one. */
export function transitionAtCut(p: Project, fromClipId: Id, toClipId: Id): Transition | undefined {
  return Object.values(p.transitions).find((t) => t.fromClipId === fromClipId && t.toClipId === toClipId)
}
