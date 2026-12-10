/**
 * Timeline editing tools (stream 2C): select left/right of a time, nudge by
 * frames, split everything, blade at a time, link/unlink separated audio,
 * overwrite a range on a track, and drop clips onto an occupied overlay spot
 * on a new track.
 *
 * Like the rest of core/timeline, mutating functions take a project draft
 * (run them inside `editorStore.apply`) and throw TimelineError on invalid
 * input, so each edit is one atomic undo step.
 */
import { clipEnd, clipsOnTrack, getTrack, isRangeFree, trackAcceptsClip, trackIndex } from '../model/queries'
import { frameDurationUs, snapToFrame, type Micros } from '../model/time'
import type { AudioClip, Clip, Id, MediaAsset, Project, VideoClip } from '../model/types'
import { createClipForMedia } from '../model/factories'
import { MIN_CLIP_DURATION, TimelineError, addTrack, deleteClips, moveClips, removeTrack, splitAt, splitClip, trimClipEnd, trimClipStart } from './operations'
import { placeMediaSequence, trackKindForClipType } from './placement'
import { rippleInsertClips } from './rippleInsert'

const unlocked = (p: Project, c: Clip) => !getTrack(p, c.trackId)?.locked

/**
 * Clips left / right of time `t` on unlocked tracks (KB-020 [ / ]).
 * 'right': every clip that starts at or after `t`. 'left': every clip that
 * ends at or before `t`. Sorted by start.
 */
export function clipsBeside(p: Project, t: Micros, side: 'left' | 'right'): Id[] {
  return Object.values(p.clips)
    .filter((c) => unlocked(p, c) && (side === 'right' ? c.start >= t : clipEnd(c) <= t))
    .sort((a, b) => a.start - b.start)
    .map((c) => c.id)
}

/**
 * Move clips by whole frames (TL-048). Throws when the move is blocked (a
 * neighbour, the timeline start, a locked track). Returns the delta in µs.
 */
export function nudgeClips(p: Project, ids: readonly Id[], frames: number, fps: number): Micros {
  if (!ids.length) throw new TimelineError('Select a clip to nudge')
  if (!Number.isFinite(frames) || frames === 0) return 0
  const live = ids.filter((id) => p.clips[id])
  if (!live.length) throw new TimelineError('Select a clip to nudge')
  const min = Math.min(...live.map((id) => p.clips[id].start))
  // Land the earliest clip on a frame boundary (no µs drift after many nudges).
  const delta = snapToFrame(min + frames * frameDurationUs(fps), fps) - min
  if (min + delta < 0) throw new TimelineError('Already at the start of the timeline')
  try {
    moveClips(p, live, delta, 0)
  } catch (e) {
    if (e instanceof TimelineError && /occupied|overlap/i.test(e.message)) throw new TimelineError('Blocked by the next clip on the track')
    throw e
  }
  return delta
}

/** Split every clip on every unlocked track at `t`, whatever is selected (TL-010). Returns the right halves. */
export function splitAllAt(p: Project, t: Micros): Id[] {
  return splitAt(p, t)
}

/**
 * Blade tool (TL-006): split `clipId` at `t`, or with `allTracks` every clip
 * under `t`. Returns the new right halves (empty when `t` is on an edge).
 */
export function bladeAt(p: Project, clipId: Id, t: Micros, allTracks = false): Id[] {
  if (allTracks) return splitAt(p, t)
  const c = p.clips[clipId]
  if (!c) throw new TimelineError('Clip not found')
  if (!unlocked(p, c)) throw new TimelineError('Track is locked')
  const r = splitClip(p, clipId, t)
  return r ? [r[1]] : []
}

// ---------------------------------------------------------------------------
// Link / unlink separated audio (KB-044)
// ---------------------------------------------------------------------------

/** Separated audio clips linked to a video clip. */
export function linkedAudioOf(p: Project, videoId: Id): AudioClip[] {
  return Object.values(p.clips).filter((c): c is AudioClip => c.type === 'audio' && c.linkedClipId === videoId)
}

/** What Link / Unlink would do for a selection, or null when neither applies. */
export function linkAction(p: Project, ids: readonly Id[]): { kind: 'link'; video: Id; audio: Id[] } | { kind: 'unlink'; audio: Id[] } | null {
  const clips = ids.map((id) => p.clips[id]).filter(Boolean)
  const linked = new Set<Id>()
  for (const c of clips) {
    if (c.type === 'audio' && c.linkedClipId && p.clips[c.linkedClipId]) linked.add(c.id)
    if (c.type === 'video') for (const a of linkedAudioOf(p, c.id)) linked.add(a.id)
  }
  if (linked.size) return { kind: 'unlink', audio: [...linked] }
  const videos = clips.filter((c): c is VideoClip => c.type === 'video')
  const audio = clips.filter((c): c is AudioClip => c.type === 'audio')
  if (videos.length !== 1 || !audio.length || audio.length + 1 !== clips.length) return null
  const v = videos[0]
  // Only the video's own separated sound can be re-linked (Restore audio deletes linked audio).
  if (!v.audioDetached || audio.some((a) => a.mediaId !== v.mediaId)) return null
  return { kind: 'link', video: v.id, audio: audio.map((a) => a.id) }
}

/** Unlink separated audio from its video: it then moves on its own (linkage no longer carries it). */
export function unlinkAudio(p: Project, ids: readonly Id[]): number {
  const a = linkAction(p, ids)
  if (!a || a.kind !== 'unlink') throw new TimelineError('Select a video and its separated audio to unlink')
  for (const id of a.audio) (p.clips[id] as AudioClip).linkedClipId = null
  return a.audio.length
}

/** Link a video (whose audio was separated) with audio clips of the same media. */
export function linkAudio(p: Project, ids: readonly Id[]): number {
  const a = linkAction(p, ids)
  if (!a || a.kind !== 'link') throw new TimelineError('Select one video with separated audio and its audio clip to link them')
  for (const id of a.audio) (p.clips[id] as AudioClip).linkedClipId = a.video
  return a.audio.length
}

// ---------------------------------------------------------------------------
// Overwrite (TL-047) and overlay drops on a new track (TL-016)
// ---------------------------------------------------------------------------

/**
 * Clear [from, to) on a track: clips there are cut at the range edges and the
 * pieces inside are deleted. Clips in `keep` are ignored. Nothing else moves.
 */
export function clearTrackRange(p: Project, trackId: Id, from: Micros, to: Micros, keep: ReadonlySet<Id> = new Set()): void {
  const track = getTrack(p, trackId)
  if (!track) throw new TimelineError('Track not found')
  if (track.locked) throw new TimelineError('Track is locked')
  if (!(to > from)) return
  const remove: Id[] = []
  for (const c of clipsOnTrack(p, trackId)) {
    if (keep.has(c.id) || c.start >= to || clipEnd(c) <= from) continue
    const end = clipEnd(c)
    // Covers the whole range: cut out the middle (the left part keeps the clip's id).
    if (c.start < from && end > to) {
      if (end - to >= MIN_CLIP_DURATION) splitClip(p, c.id, to)
      if (from - c.start >= MIN_CLIP_DURATION) trimClipEnd(p, c.id, from)
      else remove.push(c.id)
    } else if (c.start < from) {
      // Sticks into the range from the left: shorten its end (a sliver too short to keep goes).
      if (from - c.start >= MIN_CLIP_DURATION) trimClipEnd(p, c.id, from)
      else remove.push(c.id)
    } else if (end > to) {
      // Sticks out on the right: start it later (keeps its id, so links to it survive).
      if (end - to >= MIN_CLIP_DURATION) trimClipStart(p, c.id, to)
      else remove.push(c.id)
    } else remove.push(c.id)
  }
  if (!remove.length) return
  const gone = new Set(remove)
  // Separated audio of overwritten pictures stays where it is, now on its own.
  for (const c of Object.values(p.clips)) if (c.type === 'audio' && c.linkedClipId && gone.has(c.linkedClipId)) c.linkedClipId = null
  deleteClips(p, remove)
}

/**
 * Overwrite: move `ids` onto `trackId` so the earliest starts at `at`,
 * replacing whatever was in that span on the track (cut, not pushed).
 */
export function overwriteClips(p: Project, ids: readonly Id[], trackId: Id, at: Micros): { at: Micros; length: Micros } {
  if (!ids.length) throw new TimelineError('Nothing to place')
  const target = getTrack(p, trackId)
  if (!target) throw new TimelineError('Track not found')
  const moving = ids.map((id) => {
    const c = p.clips[id]
    if (!c) throw new TimelineError('Clip not found')
    if (!trackAcceptsClip(target.kind, c.type)) throw new TimelineError(`A ${target.kind} track cannot hold ${c.type} clips`)
    return c
  })
  const point = Math.max(0, Math.round(at))
  const anchor = Math.min(...moving.map((c) => c.start))
  const length = Math.max(...moving.map(clipEnd)) - anchor
  const keep = new Set(ids)
  for (const c of moving) clearTrackRange(p, trackId, point + c.start - anchor, point + clipEnd(c) - anchor, keep)
  moveClips(p, ids, point - anchor, trackIndex(p, trackId) - trackIndex(p, moving[0].trackId))
  return { at: point, length }
}

/**
 * TL-016: put clips (all from one track) on a NEW track right above
 * `targetTrackId`, starting `delta` later than now. Nothing else moves.
 * Returns the new track id.
 */
export function moveToNewTrackAbove(p: Project, ids: readonly Id[], targetTrackId: Id, delta: Micros): Id {
  if (!ids.length) throw new TimelineError('Nothing to move')
  const target = getTrack(p, targetTrackId)
  if (!target) throw new TimelineError('Track not found')
  const clips = ids.map((id) => {
    const c = p.clips[id]
    if (!c) throw new TimelineError('Clip not found')
    return c
  })
  if (new Set(clips.map((c) => c.trackId)).size !== 1) throw new TimelineError('Move clips from one track at a time')
  const kind = trackKindForClipType(clips[0].type)
  if (!trackAcceptsClip(target.kind, clips[0].type) || clips.some((c) => trackKindForClipType(c.type) !== kind)) throw new TimelineError('Those clips cannot go on that track')
  const t = addTrack(p, kind, trackIndex(p, targetTrackId))
  moveClips(p, ids, delta, trackIndex(p, t.id) - trackIndex(p, clips[0].trackId))
  return t.id
}

/** True when clips `ids` moved by `delta` onto `trackId` would overlap something there. */
export function spotTaken(p: Project, ids: readonly Id[], trackId: Id, delta: Micros): boolean {
  const ignore = new Set(ids)
  return ids.some((id) => {
    const c = p.clips[id]
    return !!c && !isRangeFree(p, trackId, c.start + delta, c.duration, ignore)
  })
}

/** True when a clip for `media` dropped at `at` on `trackId` would overlap something there. */
export function mediaDropCollides(p: Project, media: MediaAsset, trackId: Id, at: Micros): boolean {
  const c = createClipForMedia(media, { trackId, start: Math.max(0, at) })
  return !isRangeFree(p, trackId, c.start, c.duration)
}

/**
 * Drop library media onto an occupied spot of a track (TL-047): 'insert'
 * makes room (everything after the insert point moves right; a point inside
 * a clip snaps to its nearer edge), 'overwrite' replaces what is there.
 * Returns the new clip ids and where/how long the placed span is.
 */
export function dropMediaOnTrack(p: Project, media: MediaAsset, trackId: Id, at: Micros, mode: 'insert' | 'overwrite'): { ids: Id[]; at: Micros; length: Micros } {
  const target = getTrack(p, trackId)
  if (!target) throw new TimelineError('Track not found')
  if (target.locked) throw new TimelineError('Track is locked')
  const before = new Set(p.tracks.map((t) => t.id))
  // Place it anywhere first (a free track), then move it into the target with the chosen mode.
  const ids = placeMediaSequence(p, [media], Math.max(0, at))
  const fits = ids.filter((id) => trackAcceptsClip(target.kind, p.clips[id].type))
  if (!fits.length) throw new TimelineError(`A ${target.kind} track cannot hold that media`)
  const r = mode === 'insert' ? rippleInsertClips(p, fits, trackId, at) : overwriteClips(p, fits, trackId, at)
  // A track the temporary placement created and that is empty again goes away.
  for (const t of [...p.tracks]) if (!before.has(t.id) && !Object.values(p.clips).some((c) => c.trackId === t.id)) removeTrack(p, t.id)
  return { ids, ...r }
}
