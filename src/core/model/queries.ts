/** Read-only helpers over a Project. Pure; safe to use on immer drafts. */
import type { Micros } from './time'
import type { AudibleClip, Clip, CompoundClip, Id, MediaClip, Project, Track, TrackKind, VisualClip } from './types'

export function clipEnd(clip: Pick<Clip, 'start' | 'duration'>): Micros {
  return clip.start + clip.duration
}

export function isVisualClip(clip: Clip): clip is VisualClip {
  return clip.type !== 'audio'
}

export function isAudibleClip(clip: Clip): clip is AudibleClip {
  return clip.type === 'audio' || clip.type === 'video'
}

export function isMediaClip(clip: Clip): clip is MediaClip {
  return clip.type === 'video' || clip.type === 'audio'
}

export function isVisualTrackKind(kind: TrackKind): boolean {
  return kind === 'video' || kind === 'text'
}

/** Whether a clip of this type may live on a track of this kind. */
export function trackAcceptsClip(trackKind: TrackKind, clipType: Clip['type']): boolean {
  return clipType === 'audio' ? trackKind === 'audio' : isVisualTrackKind(trackKind)
}

export function getTrack(project: Project, trackId: Id): Track | undefined {
  return project.tracks.find((t) => t.id === trackId)
}

export function trackIndex(project: Project, trackId: Id): number {
  return project.tracks.findIndex((t) => t.id === trackId)
}

/** Clips on a track, sorted by start time. */
export function clipsOnTrack(project: Project, trackId: Id): Clip[] {
  return Object.values(project.clips)
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start)
}

/** End of the last clip on the timeline (the project's duration). */
export function projectDuration(project: Project): Micros {
  let end = 0
  for (const c of Object.values(project.clips)) end = Math.max(end, clipEnd(c))
  return end
}

/** Clips on `trackId` overlapping [start, end), optionally ignoring some ids. */
export function overlappingClips(
  project: Project,
  trackId: Id,
  start: Micros,
  end: Micros,
  ignore: ReadonlySet<Id> = new Set()
): Clip[] {
  return Object.values(project.clips).filter(
    (c) => c.trackId === trackId && !ignore.has(c.id) && c.start < end && clipEnd(c) > start
  )
}

/** True if [start, start+duration) is free on the track. */
export function isRangeFree(
  project: Project,
  trackId: Id,
  start: Micros,
  duration: Micros,
  ignore: ReadonlySet<Id> = new Set()
): boolean {
  return overlappingClips(project, trackId, start, start + duration, ignore).length === 0
}

/** Clips intersecting time t (start <= t < end). */
export function clipsAtTime(project: Project, t: Micros): Clip[] {
  return Object.values(project.clips).filter((c) => c.start <= t && t < clipEnd(c))
}

/** Clips that play a span of a timed source with `sourceIn` / `speed`: video, audio and compound clips. */
export function isTimedClip(clip: Clip): clip is MediaClip | CompoundClip {
  return clip.type === 'video' || clip.type === 'audio' || clip.type === 'compound'
}

/**
 * Content of nested sequence `id` as it currently is: the top-level timeline
 * when it is the innermost open one (core/timeline/compound.ts), else the
 * stored copy in `project.sequences`.
 */
export function sequenceContent(p: Project, id: Id): Pick<Project, 'tracks' | 'clips' | 'transitions' | 'markers'> | null {
  const frames = p.openSequences ?? []
  if (frames.length && frames[frames.length - 1].sequenceId === id) return p
  return p.sequences?.[id] ?? null
}

/** Length of a timeline (end of its last clip). */
export function timelineDuration(t: Pick<Project, 'clips'>): Micros {
  let end = 0
  for (const c of Object.values(t.clips)) end = Math.max(end, clipEnd(c))
  return end
}

/** Source-media span consumed by a media clip (µs of source). */
export function sourceSpan(clip: Pick<MediaClip, 'duration' | 'speed'>): Micros {
  return Math.round(clip.duration * clip.speed)
}

/** Ids of all clips in the same group as `clipId` (including itself). */
export function groupMembers(project: Project, clipId: Id): Id[] {
  const clip = project.clips[clipId]
  if (!clip) return []
  if (!clip.groupId) return [clipId]
  return Object.values(project.clips)
    .filter((c) => c.groupId === clip.groupId)
    .map((c) => c.id)
}

/** Number of clips referencing a media asset. */
export function mediaUsageCount(project: Project, mediaId: Id): number {
  let n = 0
  for (const c of Object.values(project.clips)) if ('mediaId' in c && c.mediaId === mediaId) n++
  // Clips inside compound clips (nested sequences) and timelines stashed while one is open.
  const open = new Set((project.openSequences ?? []).map((f) => f.sequenceId))
  for (const f of project.openSequences ?? []) for (const c of Object.values(f.parent.clips)) if ('mediaId' in c && c.mediaId === mediaId) n++
  for (const s of Object.values(project.sequences ?? {})) {
    if (open.has(s.id)) continue
    for (const c of Object.values(s.clips)) if ('mediaId' in c && c.mediaId === mediaId) n++
  }
  return n
}
