/**
 * Ripple insert (CapCut main-track style).
 *
 * `rippleInsertClips` moves clips onto a track at time `at` and makes room for
 * them: every clip that starts at or after `at` on EVERY unlocked track (text,
 * stickers, overlays, audio) shifts right by the inserted length, and so do
 * markers, so everything stays in sync with the footage it belonged to.
 * Clips on other tracks that are playing across `at` (e.g. background music)
 * are left alone. Locked tracks never move.
 *
 * If `at` falls inside a clip on the target track, `inside` decides what
 * happens: 'nearest' (default, used for drag and drop) moves the insert point
 * to that clip's closer edge; 'split' (insert at playhead) cuts the clip there,
 * together with its separated audio, and inserts between the halves.
 *
 * Like every op in core/timeline, this MUTATES the project and is meant to run
 * inside `editorStore.apply`.
 */
import { clipEnd, clipsOnTrack, getTrack, isRangeFree, trackAcceptsClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { AudioClip, Clip, Id, Project, Track } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, pruneTransitions, splitClip } from './operations'

export interface RippleInsertOptions {
  /** What to do when `at` is inside a clip on the target track. Default 'nearest'. */
  inside?: 'nearest' | 'split'
}

export interface RippleInsertResult {
  /** Where the inserted clips start. */
  at: Micros
  /** How far everything after `at` moved right. */
  length: Micros
}

/**
 * The main track: the bottom-most video track that is not an adjustment
 * track (the "Main" row a new project starts with). Null if there is none.
 */
export function mainTrack(p: Project): Track | null {
  for (let i = p.tracks.length - 1; i >= 0; i--) {
    const t = p.tracks[i]
    if (t.kind === 'video' && !t.adjustment) return t
  }
  return null
}

/** The clip on `trackId` that `t` falls strictly inside (start < t < end), ignoring `ignore`. */
function clipAcross(p: Project, trackId: Id, t: Micros, ignore: ReadonlySet<Id>): Clip | undefined {
  return clipsOnTrack(p, trackId).find((c) => !ignore.has(c.id) && c.start < t && t < clipEnd(c))
}

/**
 * Where a drag-and-drop insert at `at` on `trackId` would land: `at` itself,
 * or the nearer edge of the clip it falls inside.
 */
export function insertPointFor(p: Project, trackId: Id, at: Micros, ignore: ReadonlySet<Id> = new Set()): Micros {
  const t = Math.max(0, at)
  const c = clipAcross(p, trackId, t, ignore)
  if (!c) return t
  return t - c.start <= clipEnd(c) - t ? c.start : clipEnd(c)
}

/** Separated audio clips linked to a video clip. */
function linkedAudio(p: Project, videoId: Id): AudioClip[] {
  return Object.values(p.clips).filter((a): a is AudioClip => a.type === 'audio' && a.linkedClipId === videoId)
}

/**
 * Move clips `ids` onto `trackId` so the earliest starts at `at`, pushing
 * everything at or after `at` on all unlocked tracks right by their length.
 * The clips keep their spacing. A moved video clip's separated audio moves
 * with it (on its own track). Throws TimelineError when the move isn't possible.
 */
export function rippleInsertClips(p: Project, ids: readonly Id[], trackId: Id, at: Micros, opts: RippleInsertOptions = {}): RippleInsertResult {
  if (!ids.length) throw new TimelineError('Nothing to insert')
  const target = getTrack(p, trackId)
  if (!target) throw new TimelineError(`Track ${trackId} not found`)
  if (target.locked) throw new TimelineError('Track is locked')
  const moving = ids.map((id) => {
    const c = p.clips[id]
    if (!c) throw new TimelineError(`Clip ${id} not found`)
    if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
    if (!trackAcceptsClip(target.kind, c.type)) throw new TimelineError(`A ${target.kind} track cannot hold ${c.type} clips`)
    return c
  })
  const anchor = Math.min(...moving.map((c) => c.start))
  const length = Math.max(...moving.map(clipEnd)) - anchor
  const offsets = new Map(moving.map((c) => [c.id, c.start - anchor]))

  // Separated audio of moved video clips travels with its video.
  const lifted = new Set(ids)
  const companions: { a: AudioClip; videoId: Id; offset: Micros; original: Micros }[] = []
  for (const c of moving) {
    if (c.type !== 'video' || !c.audioDetached) continue
    for (const a of linkedAudio(p, c.id)) {
      if (lifted.has(a.id) || getTrack(p, a.trackId)?.locked) continue
      lifted.add(a.id)
      companions.push({ a, videoId: c.id, offset: a.start - c.start, original: a.start })
    }
  }

  // Resolve the insert point on the target track.
  let point = Math.max(0, Math.round(at))
  const across = clipAcross(p, trackId, point, lifted)
  if (across) {
    const split = opts.inside === 'split' && point - across.start >= MIN_CLIP_DURATION && clipEnd(across) - point >= MIN_CLIP_DURATION
    if (split) {
      const r = splitClip(p, across.id, point)
      if (!r) throw new TimelineError('Could not split the clip there')
      // Keep picture and separated sound together: split the linked audio at the same moment.
      if (across.type === 'video' && across.audioDetached) {
        for (const a of linkedAudio(p, across.id)) {
          if (lifted.has(a.id) || getTrack(p, a.trackId)?.locked || !(a.start < point && point < clipEnd(a))) continue
          const ar = splitClip(p, a.id, point)
          if (ar) (p.clips[ar[1]] as AudioClip).linkedClipId = r[1]
        }
      }
    } else {
      point = insertPointFor(p, trackId, point, lifted)
    }
  }

  // Make room: everything at or after the insert point, on every unlocked track, moves right.
  for (const c of Object.values(p.clips)) {
    if (lifted.has(c.id) || c.start < point) continue
    if (getTrack(p, c.trackId)?.locked) continue
    c.start += length
  }
  for (const m of p.markers) if (m.time >= point) m.time += length

  // Drop the clips into the gap.
  for (const c of moving) {
    c.trackId = trackId
    c.start = point + offsets.get(c.id)!
  }
  for (const { a, videoId, offset, original } of companions) {
    const wanted = p.clips[videoId].start + offset
    const ignore = new Set([a.id])
    if (wanted >= 0 && isRangeFree(p, a.trackId, wanted, a.duration, ignore)) a.start = wanted
    else a.start = original >= point ? original + length : original
  }
  for (const c of moving) {
    if (!isRangeFree(p, trackId, c.start, c.duration, new Set([c.id]))) throw new TimelineError('Could not make room there')
  }
  pruneTransitions(p)
  return { at: point, length }
}
