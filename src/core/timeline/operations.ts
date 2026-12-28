/**
 * Timeline editing operations.
 *
 * Every function MUTATES the project passed in and is designed to run inside
 * an immer recipe (`store.apply(label, (p) => moveClip(p, ...))`), which makes
 * each call an atomic, undoable step. Operations validate their input and throw
 * `TimelineError` (leaving the draft to be discarded) instead of producing an
 * invalid project.
 *
 * Invariants maintained here (checked by validateProject in tests):
 *  - clips on the same track never overlap
 *  - every clip's trackId exists and the track accepts its type
 *  - media clips never read outside [0, media.duration] of their source
 *  - transitions only exist between adjacent clips on the same track
 */
import { cloneModel, createId } from '../model/ids'
import { sliceKeyframes } from '../model/keyframes'
import { shiftWords, splitCaptionWords } from '../text/words'
import { createTrack } from '../model/factories'
import { adjustmentTrackFor } from './adjustment'
import { retimeCurvedClip } from '../speed/speedOps'
import { shiftClipMarkers, splitClipMarkers } from './clipMarkers'
import {
  clipEnd,
  clipsOnTrack,
  getTrack,
  isMediaClip,
  isRangeFree,
  isTimedClip,
  sequenceContent,
  timelineDuration,
  sourceSpan,
  trackAcceptsClip,
  trackIndex
} from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, Id, Marker, Project, Track, TrackKind, TransitionType } from '../model/types'

export class TimelineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TimelineError'
  }
}

/** Shortest clip the timeline allows (1ms). UI should additionally clamp to one frame. */
export const MIN_CLIP_DURATION: Micros = 1000

function requireClip(p: Project, id: Id): Clip {
  const c = p.clips[id]
  if (!c) throw new TimelineError(`Clip ${id} not found`)
  return c
}

function requireTrack(p: Project, id: Id): Track {
  const t = getTrack(p, id)
  if (!t) throw new TimelineError(`Track ${id} not found`)
  return t
}

function requireUnlocked(p: Project, trackId: Id): void {
  if (requireTrack(p, trackId).locked) throw new TimelineError('Track is locked')
}

/** Max timeline duration a media clip can have given its sourceIn and speed. */
export function maxDurationFor(p: Project, clip: Clip): Micros {
  if (clip.type === 'compound') {
    // The rest of the nested sequence from the in-point.
    const seq = sequenceContent(p, clip.sequenceId)
    if (!seq) return Number.MAX_SAFE_INTEGER
    return Math.max(MIN_CLIP_DURATION, Math.floor((timelineDuration(seq) - clip.sourceIn) / clip.speed))
  }
  if (!isMediaClip(clip) || clip.type === 'video' && clip.freezeFrame) return Number.MAX_SAFE_INTEGER
  const media = p.media[clip.mediaId]
  if (!media) return Number.MAX_SAFE_INTEGER
  return Math.floor((media.duration - clip.sourceIn) / clip.speed)
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

/** Insert a new track at `index` (0 = top). Defaults: visual tracks go on top, audio at the bottom. */
export function addTrack(p: Project, kind: TrackKind, index?: number, name?: string): Track {
  const sameKind = p.tracks.filter((t) => t.kind === kind).length
  const track = createTrack(kind, name ?? `${kind === 'video' ? 'Video' : kind === 'text' ? 'Text' : 'Audio'} ${sameKind + 1}`)
  const at = index ?? (kind === 'audio' ? p.tracks.length : 0)
  p.tracks.splice(Math.max(0, Math.min(at, p.tracks.length)), 0, track)
  return track
}

/** Remove a track and all of its clips/transitions. */
export function removeTrack(p: Project, trackId: Id): void {
  const i = trackIndex(p, trackId)
  if (i < 0) throw new TimelineError(`Track ${trackId} not found`)
  for (const c of Object.values(p.clips)) if (c.trackId === trackId) delete p.clips[c.id]
  p.tracks.splice(i, 1)
  pruneTransitions(p)
}

/** Move a track to a new display index (changes visual layering). */
export function moveTrack(p: Project, trackId: Id, toIndex: number): void {
  const from = trackIndex(p, trackId)
  if (from < 0) throw new TimelineError(`Track ${trackId} not found`)
  const [t] = p.tracks.splice(from, 1)
  p.tracks.splice(Math.max(0, Math.min(toIndex, p.tracks.length)), 0, t)
}

export function updateTrack(p: Project, trackId: Id, patch: Partial<Omit<Track, 'id' | 'kind'>>): void {
  Object.assign(requireTrack(p, trackId), patch)
}

// ---------------------------------------------------------------------------
// Clips: add / move / trim / split / delete
// ---------------------------------------------------------------------------

export function addClip(p: Project, clip: Clip): Clip {
  const track = requireTrack(p, clip.trackId)
  if (track.locked) throw new TimelineError('Track is locked')
  if (!trackAcceptsClip(track.kind, clip.type)) throw new TimelineError(`A ${track.kind} track cannot hold ${clip.type} clips`)
  if (clip.start < 0) throw new TimelineError('Clip cannot start before 0')
  if (clip.duration < MIN_CLIP_DURATION) throw new TimelineError('Clip is too short')
  if (!isRangeFree(p, clip.trackId, clip.start, clip.duration)) throw new TimelineError('That position is occupied')
  p.clips[clip.id] = clip
  return clip
}

/**
 * Find the first track (top to bottom) of a compatible kind with free space at
 * [start, start+duration); create a new one if none. Used for drops/pastes.
 */
export function findOrCreateTrackFor(p: Project, clipType: Clip['type'], start: Micros, duration: Micros, preferTrackId?: Id): Track {
  if (preferTrackId) {
    const t = getTrack(p, preferTrackId)
    if (t && !t.locked && trackAcceptsClip(t.kind, clipType) && isRangeFree(p, t.id, start, duration)) return t
  }
  // Adjustment layers only affect what is below them: keep them on adjustment tracks above the footage.
  if (clipType === 'adjustment') return adjustmentTrackFor(p, start, duration)
  const kind: TrackKind = clipType === 'audio' ? 'audio' : clipType === 'text' || clipType === 'shape' ? 'text' : 'video'
  const candidates = p.tracks.filter((t) => !t.locked && trackAcceptsClip(t.kind, clipType))
  const free = candidates.find((t) => isRangeFree(p, t.id, start, duration))
  return free ?? addTrack(p, kind)
}

/**
 * Move clips by `delta` µs, and optionally `trackDelta` tracks (positive = down
 * the list). All moved clips go together or not at all.
 */
export function moveClips(p: Project, ids: readonly Id[], delta: Micros, trackDelta = 0): void {
  const moving = new Set(ids)
  const plans = ids.map((id) => {
    const c = requireClip(p, id)
    requireUnlocked(p, c.trackId)
    const ti = trackIndex(p, c.trackId) + trackDelta
    const target = p.tracks[ti]
    if (!target) throw new TimelineError('No track there')
    if (target.locked) throw new TimelineError('Target track is locked')
    if (!trackAcceptsClip(target.kind, c.type)) throw new TimelineError(`A ${target.kind} track cannot hold ${c.type} clips`)
    const start = c.start + delta
    if (start < 0) throw new TimelineError('Clip cannot start before 0')
    return { c, start, trackId: target.id }
  })
  for (const plan of plans) {
    if (!isRangeFree(p, plan.trackId, plan.start, plan.c.duration, moving))
      throw new TimelineError('That position is occupied')
  }
  // Moved clips must not overlap each other either.
  for (let i = 0; i < plans.length; i++)
    for (let j = i + 1; j < plans.length; j++) {
      const a = plans[i]
      const b = plans[j]
      if (a.trackId === b.trackId && a.start < b.start + b.c.duration && b.start < a.start + a.c.duration)
        throw new TimelineError('Clips would overlap')
    }
  for (const plan of plans) {
    plan.c.start = plan.start
    plan.c.trackId = plan.trackId
  }
  pruneTransitions(p)
}

/** Move one clip to an absolute start and track. */
export function moveClip(p: Project, id: Id, start: Micros, trackId?: Id): void {
  const c = requireClip(p, id)
  const target = trackId ?? c.trackId
  const delta = trackIndex(p, target) - trackIndex(p, c.trackId)
  moveClips(p, [id], start - c.start, delta)
}

export interface TrimOptions {
  /**
   * Ripple trim: the clip keeps its position, and every later clip on the same
   * track shifts by the change in duration (so no gap opens and nothing is
   * overwritten). Trimming the start in ripple mode changes the in-point while
   * the clip stays anchored at its current start.
   */
  ripple?: boolean
}

/** Shift every clip on `trackId` that starts at or after `from` by `delta` (except `skip`). */
function shiftLaterClips(p: Project, trackId: Id, from: Micros, delta: Micros, skip: Id): void {
  if (delta === 0) return
  for (const o of clipsOnTrack(p, trackId)) if (o.id !== skip && o.start >= from) o.start += delta
}

/**
 * Move the clip's left edge to `newStart` (timeline µs), keeping its right edge
 * fixed. For media clips the source in-point moves with it.
 * With `ripple`, the clip stays where it starts, its in-point moves by the same
 * amount, and later clips on the track shift to follow its new end.
 */
export function trimClipStart(p: Project, id: Id, newStart: Micros, opts: TrimOptions = {}): void {
  const c = requireClip(p, id)
  requireUnlocked(p, c.trackId)
  const end = clipEnd(c)
  const media = (isMediaClip(c) && !(c.type === 'video' && c.freezeFrame)) || c.type === 'compound'
  if (opts.ripple) {
    // delta > 0 shortens (in-point moves later), delta < 0 extends.
    let delta = Math.min(newStart - c.start, c.duration - MIN_CLIP_DURATION)
    if (media) delta = Math.max(delta, -Math.floor(c.sourceIn / c.speed))
    if (isMediaClip(c) && c.speedCurve) delta = Math.max(delta, 0) // a ramp can't be extended past its start
    if (delta === 0) return
    c.keyframes = sliceKeyframes(c.keyframes, delta, c.duration)
    if (c.type === 'text') shiftWords(c.text, delta)
    shiftClipMarkers(c, delta)
    if (isMediaClip(c) && c.speedCurve) retimeCurvedClip(c, delta, c.duration)
    else {
      if (media) c.sourceIn = Math.max(0, c.sourceIn + Math.round(delta * c.speed))
      c.duration -= delta
    }
    shiftLaterClips(p, c.trackId, end, -delta, c.id)
    pruneTransitions(p)
    return
  }
  let start = Math.min(newStart, end - MIN_CLIP_DURATION)
  start = Math.max(0, start)
  if (media) {
    // Can't extend before source time 0.
    const earliest = c.start - Math.floor(c.sourceIn / c.speed)
    start = Math.max(start, earliest)
  }
  // Don't run into the previous clip.
  const prev = clipsOnTrack(p, c.trackId).filter((o) => o.id !== c.id && clipEnd(o) <= c.start).pop()
  if (prev) start = Math.max(start, clipEnd(prev))
  if (isMediaClip(c) && c.speedCurve) start = Math.max(start, c.start) // a ramp can't be extended past its start
  const delta = start - c.start
  if (delta === 0) return
  if (isMediaClip(c) && c.speedCurve) retimeCurvedClip(c, delta, c.duration)
  else if (isTimedClip(c)) c.sourceIn = Math.max(0, c.sourceIn + Math.round(delta * c.speed))
  c.keyframes = sliceKeyframes(c.keyframes, delta, c.duration)
  if (c.type === 'text') shiftWords(c.text, delta)
  shiftClipMarkers(c, delta)
  c.start = start
  c.duration = end - start
  pruneTransitions(p)
}

/**
 * Move the clip's right edge to `newEnd`, clamped to source length and the next
 * clip. With `ripple`, later clips on the track move with the edge instead of
 * limiting it.
 */
export function trimClipEnd(p: Project, id: Id, newEnd: Micros, opts: TrimOptions = {}): void {
  const c = requireClip(p, id)
  requireUnlocked(p, c.trackId)
  const oldEnd = clipEnd(c)
  let duration = Math.max(MIN_CLIP_DURATION, newEnd - c.start)
  duration = Math.min(duration, maxDurationFor(p, c))
  if (!opts.ripple) {
    const next = clipsOnTrack(p, c.trackId).find((o) => o.id !== c.id && o.start >= oldEnd)
    if (next) duration = Math.min(duration, next.start - c.start)
  }
  if (isMediaClip(c) && c.speedCurve) duration = Math.min(duration, c.duration) // a ramp can't be extended past its end
  if (duration === c.duration) return
  if (Object.keys(c.keyframes).length) c.keyframes = sliceKeyframes(c.keyframes, 0, duration)
  const delta = duration - c.duration
  if (isMediaClip(c) && c.speedCurve) {
    retimeCurvedClip(c, 0, duration)
    if (opts.ripple) shiftLaterClips(p, c.trackId, oldEnd, delta, c.id)
    pruneTransitions(p)
    return
  }
  c.duration = duration
  if (opts.ripple) shiftLaterClips(p, c.trackId, oldEnd, delta, c.id)
  pruneTransitions(p)
}

/**
 * Split a clip at timeline time `t`. Returns [leftId, rightId] (left keeps the
 * original id). No-op (returns null) if t is not strictly inside the clip.
 */
export function splitClip(p: Project, id: Id, t: Micros): [Id, Id] | null {
  const c = requireClip(p, id)
  requireUnlocked(p, c.trackId)
  const offset = t - c.start
  if (offset < MIN_CLIP_DURATION || c.duration - offset < MIN_CLIP_DURATION) return null
  const right = cloneModel(c)
  right.id = createId('clp')
  right.start = t
  right.duration = c.duration - offset
  right.keyframes = sliceKeyframes(c.keyframes, offset, c.duration)
  if (isMediaClip(right) && isMediaClip(c) && c.speedCurve) {
    // Each half keeps its part of the ramp (retime works from the unsplit clip's extent).
    right.duration = c.duration
    retimeCurvedClip(right, offset, c.duration)
    retimeCurvedClip(c, 0, offset)
  } else if (isTimedClip(right) && isTimedClip(c) && !(c.type === 'video' && c.freezeFrame)) {
    right.sourceIn = c.sourceIn + Math.round(offset * c.speed)
  }
  // Fade-in belongs to the left half, fade-out to the right half.
  if ('audio' in c && 'audio' in right) {
    c.audio.fadeOut = 0
    right.audio.fadeIn = 0
  }
  if ('visual' in c && 'visual' in right) {
    c.visual.animationOut = null
    right.visual.animationIn = null
  }
  if (c.type === 'text' && right.type === 'text') splitCaptionWords(c, right, offset)
  splitClipMarkers(c, right, offset)
  c.keyframes = sliceKeyframes(c.keyframes, 0, offset)
  c.duration = offset
  p.clips[right.id] = right
  // A transition that started from the original clip now starts from the right half.
  for (const tr of Object.values(p.transitions)) if (tr.fromClipId === c.id) tr.fromClipId = right.id
  return [c.id, right.id]
}

/**
 * Split every clip under time `t`. If `ids` is given, only those clips;
 * otherwise all clips on unlocked tracks. Returns the ids of the new right halves.
 */
export function splitAt(p: Project, t: Micros, ids?: readonly Id[]): Id[] {
  const targets = (ids ?? Object.keys(p.clips)).filter((id) => {
    const c = p.clips[id]
    return c && c.start < t && t < clipEnd(c) && !getTrack(p, c.trackId)?.locked
  })
  const out: Id[] = []
  for (const id of targets) {
    const r = splitClip(p, id, t)
    if (r) out.push(r[1])
  }
  return out
}

/**
 * Delete clips. With `ripple`, later clips on each affected track shift left
 * to close the gap (per track, by the total deleted span on that track before them).
 */
export function deleteClips(p: Project, ids: readonly Id[], opts: { ripple?: boolean } = {}): void {
  const removed = ids.map((id) => requireClip(p, id))
  for (const c of removed) requireUnlocked(p, c.trackId)
  for (const c of removed) delete p.clips[c.id]
  if (opts.ripple) {
    const byTrack = new Map<Id, Clip[]>()
    for (const c of removed) byTrack.set(c.trackId, [...(byTrack.get(c.trackId) ?? []), c])
    for (const [trackId, gone] of byTrack) {
      for (const other of clipsOnTrack(p, trackId)) {
        const shift = gone.filter((g) => clipEnd(g) <= other.start).reduce((s, g) => s + g.duration, 0)
        other.start -= shift
      }
    }
  }
  pruneTransitions(p)
}

/** Remove the empty gap containing time `t` on a track by shifting later clips left. */
export function closeGap(p: Project, trackId: Id, t: Micros): void {
  requireUnlocked(p, trackId)
  const clips = clipsOnTrack(p, trackId)
  if (clips.some((c) => c.start <= t && t < clipEnd(c))) return
  const prevEnd = clips.filter((c) => clipEnd(c) <= t).reduce((m, c) => Math.max(m, clipEnd(c)), 0)
  const later = clips.filter((c) => c.start > t)
  if (!later.length) return
  const gap = later[0].start - prevEnd
  for (const c of later) c.start -= gap
}

/**
 * Duplicate clips; copies are placed right after the selection's end on the
 * same track when free, otherwise on a free/new compatible track.
 * Returns the new ids in the same order.
 */
export function duplicateClips(p: Project, ids: readonly Id[]): Id[] {
  const src = ids.map((id) => requireClip(p, id))
  if (!src.length) return []
  const selStart = Math.min(...src.map((c) => c.start))
  const selEnd = Math.max(...src.map(clipEnd))
  return pasteClips(p, src, selEnd, { anchor: selStart })
}

/**
 * Insert copies of `clips` (which may come from a clipboard, i.e. not in the
 * project) so that the earliest one starts at `at`. Each clip tries its
 * original track first, then any free compatible track, then a new track.
 * Groups are preserved with fresh group ids.
 */
export function pasteClips(p: Project, clips: readonly Clip[], at: Micros, opts: { anchor?: Micros; preferTrackId?: Id } = {}): Id[] {
  if (!clips.length) return []
  const anchor = opts.anchor ?? Math.min(...clips.map((c) => c.start))
  const groupMap = new Map<Id, Id>()
  const out: Id[] = []
  for (const original of clips) {
    const copy = cloneModel(original)
    copy.id = createId('clp')
    copy.start = Math.max(0, at + (original.start - anchor))
    if (copy.groupId) {
      if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, createId('grp'))
      copy.groupId = groupMap.get(copy.groupId)!
    }
    if ('mediaId' in copy && !p.media[copy.mediaId]) throw new TimelineError('Pasted clip references missing media')
    // A paste aimed at a track (context menu "Paste here") tries that track first when the clip fits there.
    const aimed = opts.preferTrackId && getTrack(p, opts.preferTrackId) && trackAcceptsClip(getTrack(p, opts.preferTrackId)!.kind, copy.type) ? opts.preferTrackId : undefined
    const track = findOrCreateTrackFor(p, copy.type, copy.start, copy.duration, aimed ?? original.trackId)
    copy.trackId = track.id
    if (copy.type === 'audio') copy.linkedClipId = null
    p.clips[copy.id] = copy
    out.push(copy.id)
  }
  return out
}

export function setClipsEnabled(p: Project, ids: readonly Id[], enabled: boolean): void {
  for (const id of ids) requireClip(p, id).enabled = enabled
}

/** Put clips in one new group. Returns the group id. */
export function groupClips(p: Project, ids: readonly Id[]): Id {
  if (ids.length < 2) throw new TimelineError('Select at least two clips to group')
  const gid = createId('grp')
  for (const id of ids) requireClip(p, id).groupId = gid
  return gid
}

export function ungroupClips(p: Project, ids: readonly Id[]): void {
  const groups = new Set(ids.map((id) => requireClip(p, id).groupId).filter(Boolean))
  for (const c of Object.values(p.clips)) if (c.groupId && groups.has(c.groupId)) c.groupId = null
}

/**
 * Change playback speed, keeping the clip's start and source in-point; its
 * timeline duration scales accordingly (clamped to free space and source).
 */
export function setClipSpeed(p: Project, id: Id, speed: number): void {
  const c = requireClip(p, id)
  if (!isTimedClip(c)) throw new TimelineError('Only video/audio/compound clips have speed')
  requireUnlocked(p, c.trackId)
  if (!(speed > 0)) throw new TimelineError('Speed must be positive')
  const span = sourceSpan(c)
  c.speed = speed
  if (c.type !== 'compound') c.speedCurve = null // a constant speed replaces any ramp
  const wanted = Math.max(MIN_CLIP_DURATION, Math.round(span / speed))
  const next = clipsOnTrack(p, c.trackId).find((o) => o.id !== c.id && o.start >= c.start)
  const room = next ? next.start - c.start : Number.MAX_SAFE_INTEGER
  c.duration = Math.min(wanted, room, maxDurationFor(p, c))
  if (Object.keys(c.keyframes).length) c.keyframes = sliceKeyframes(c.keyframes, 0, c.duration)
  pruneTransitions(p)
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

/** Add (or replace) a transition at the cut between two adjacent clips. */
export function setTransition(p: Project, fromClipId: Id, toClipId: Id, type: TransitionType, duration: Micros): Id {
  const a = requireClip(p, fromClipId)
  const b = requireClip(p, toClipId)
  if (a.trackId !== b.trackId || clipEnd(a) !== b.start) throw new TimelineError('Transitions need two touching clips on one track')
  if (a.type === 'audio') throw new TimelineError('Use audio fades for audio clips')
  if (a.type === 'adjustment' || b.type === 'adjustment') throw new TimelineError('Adjustment layers do not take transitions')
  const maxDur = Math.min(a.duration, b.duration)
  const d = Math.max(MIN_CLIP_DURATION, Math.min(duration, maxDur))
  const existing = Object.values(p.transitions).find((t) => t.fromClipId === fromClipId && t.toClipId === toClipId)
  if (existing) {
    existing.type = type
    existing.duration = d
    return existing.id
  }
  const id = createId('trn')
  p.transitions[id] = { id, type, trackId: a.trackId, fromClipId, toClipId, duration: d }
  return id
}

/** Drop transitions whose clips no longer exist or are no longer adjacent. */
export function pruneTransitions(p: Project): void {
  for (const t of Object.values(p.transitions)) {
    const a = p.clips[t.fromClipId]
    const b = p.clips[t.toClipId]
    if (!a || !b || a.trackId !== b.trackId || clipEnd(a) !== b.start) delete p.transitions[t.id]
    else t.trackId = a.trackId
  }
}

// ---------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------

export function addMarker(p: Project, time: Micros, label = '', color = '#f5a524'): Marker {
  const m: Marker = { id: createId('mrk'), time: Math.max(0, time), label, color }
  p.markers.push(m)
  p.markers.sort((a, b) => a.time - b.time)
  return m
}

export function updateMarker(p: Project, id: Id, patch: Partial<Omit<Marker, 'id'>>): void {
  const m = p.markers.find((x) => x.id === id)
  if (!m) throw new TimelineError('Marker not found')
  Object.assign(m, patch)
  p.markers.sort((a, b) => a.time - b.time)
}

export function removeMarker(p: Project, id: Id): void {
  p.markers = p.markers.filter((m) => m.id !== id)
}
