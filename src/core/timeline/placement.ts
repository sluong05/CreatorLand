/**
 * Placing imported media on the timeline (files dropped from Finder).
 *
 * Several files go one after another starting at `start`. Visual media
 * (video, photos) lands where it will be SEEN: the lowest video track that is
 * free over the whole run and has no occupied video track above it; when the
 * top video track is busy a new video track is added on top. Audio-only files
 * go to the first free audio track (a new one at the bottom if none).
 *
 * When the drop target is a specific timeline row, `preferTrackId` (or
 * `newTrack`) overrides that choice for the clips that fit it.
 */
import { createClipForMedia } from '../model/factories'
import { isRangeFree, trackAcceptsClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, Id, MediaAsset, Project, Track, TrackKind } from '../model/types'
import { addClip, addTrack, findOrCreateTrackFor } from './operations'

export interface PlaceMediaOptions {
  /** Timeline row the files were dropped on (used when it fits the clip and is free). */
  preferTrackId?: Id
  /** Dropped above the first / below the last row: put the clips on a new track there. */
  newTrack?: 'above' | 'below'
}

/** Track kind a clip type lives on. */
export function trackKindForClipType(type: Clip['type']): TrackKind {
  return type === 'audio' ? 'audio' : type === 'text' || type === 'shape' ? 'text' : 'video'
}

/** Index for a new track of `kind` placed above the first / below the last track of its zone. */
export function newTrackIndex(p: Project, kind: TrackKind, where: 'above' | 'below'): number {
  if (where === 'above') {
    if (kind !== 'audio') return 0
    const firstAudio = p.tracks.findIndex((t) => t.kind === 'audio')
    return firstAudio < 0 ? p.tracks.length : firstAudio
  }
  if (kind === 'audio') return p.tracks.length
  let last = -1
  p.tracks.forEach((t, i) => t.kind !== 'audio' && (last = i))
  return last + 1
}

/**
 * The video track a new visual clip covering [start, start+duration) should go
 * on so it is visible: walk video tracks top-down while they are free, and take
 * the lowest of that free run. Returns null when the top video track is busy
 * (or locked), meaning a new track on top is needed.
 */
export function visibleVideoTrackFor(p: Project, start: Micros, duration: Micros): Track | null {
  let best: Track | null = null
  for (const t of p.tracks) {
    if (t.kind !== 'video') continue
    if (t.locked || !isRangeFree(p, t.id, start, duration)) break
    best = t
  }
  return best
}

/**
 * Add clips for `media` in order, back to back from `start`. Returns the new
 * clip ids. Throws (via the timeline operations) if a clip can't be placed.
 */
export function placeMediaSequence(p: Project, media: readonly MediaAsset[], start: Micros, opts: PlaceMediaOptions = {}): Id[] {
  const clips = media.map((m) => createClipForMedia(m, { trackId: '', start: 0 }))
  if (!clips.length) return []
  // Lay the run out first so the visual track can be chosen for its whole span.
  let t = start
  const starts = clips.map((c) => {
    const s = t
    t += c.duration
    return s
  })
  const visual = clips.map((c, i) => ({ c, s: starts[i] })).filter(({ c }) => c.type !== 'audio')
  const visualSpan = visual.length ? { from: visual[0].s, to: visual[visual.length - 1].s + visual[visual.length - 1].c.duration } : null

  const preferred = opts.preferTrackId ? p.tracks.find((tr) => tr.id === opts.preferTrackId) : undefined
  const trackFor: Partial<Record<'visual' | 'audio', Id>> = {}
  const ids: Id[] = []
  clips.forEach((c, i) => {
    const s = starts[i]
    const zone = c.type === 'audio' ? 'audio' : 'visual'
    const kind = trackKindForClipType(c.type)
    let track: Track | undefined
    const prev = trackFor[zone] ? p.tracks.find((tr) => tr.id === trackFor[zone]) : undefined
    if (prev && isRangeFree(p, prev.id, s, c.duration)) track = prev
    else if (opts.newTrack && !prev) track = addTrack(p, kind, newTrackIndex(p, kind, opts.newTrack))
    else if (preferred && !prev && !preferred.locked && trackAcceptsClip(preferred.kind, c.type) && isRangeFree(p, preferred.id, s, c.duration)) track = preferred
    else if (opts.preferTrackId || opts.newTrack || zone === 'audio') track = findOrCreateTrackFor(p, c.type, s, c.duration, prev?.id)
    else {
      const span = visualSpan!
      track = visibleVideoTrackFor(p, span.from, span.to - span.from) ?? visibleVideoTrackFor(p, s, c.duration) ?? addTrack(p, 'video', 0)
    }
    trackFor[zone] = track.id
    ids.push(addClip(p, { ...c, start: s, trackId: track.id } as Clip).id)
  })
  return ids
}
