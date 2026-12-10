/**
 * Audio-to-audio crossfades on audio tracks (AU-006).
 *
 * Tracks never hold overlapping clips, so a crossfade between two audio clips
 * that touch on one audio track is stored like a video transition: a
 * `cross-dissolve` entry in `project.transitions` centred on the cut.
 * `resolveAudio` (core/composition/resolve.ts `applyTransitionCrossfades`)
 * turns it into equal-power ramps, extending each clip into its unused source
 * (handles) so both sounds play through the window; preview and export mix
 * from those same segments. The timeline shows it with the transition badge
 * (drag the edges to change the length; Delete removes it).
 */
import type { Micros } from '../model/time'
import type { Clip, Id, Project } from '../model/types'
import { clipEnd } from '../model/queries'
import { TimelineError } from '../timeline/operations'
import { clampTransitionDuration } from '../timeline/transitions'
import { createId } from '../model/ids'

/** Default audio crossfade length (0.5 s). */
export const DEFAULT_AUDIO_CROSSFADE: Micros = 500_000

export interface AudioCut {
  fromClipId: Id
  toClipId: Id
  time: Micros
}

function isAudioTrackClip(p: Project, c: Clip | undefined): c is Clip & { type: 'audio' } {
  return !!c && c.type === 'audio' && p.tracks.find((t) => t.id === c.trackId)?.kind === 'audio'
}

/** Every cut between two touching audio clips on audio tracks, left to right. */
export function audioCuts(p: Project): AudioCut[] {
  const byTrack = new Map<Id, Clip[]>()
  for (const c of Object.values(p.clips)) {
    if (!isAudioTrackClip(p, c)) continue
    const list = byTrack.get(c.trackId) ?? []
    list.push(c)
    byTrack.set(c.trackId, list)
  }
  const out: AudioCut[] = []
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.start - b.start)
    for (let i = 1; i < list.length; i++) {
      if (clipEnd(list[i - 1]) === list[i].start) out.push({ fromClipId: list[i - 1].id, toClipId: list[i].id, time: list[i].start })
    }
  }
  return out.sort((a, b) => a.time - b.time)
}

/**
 * The cuts a "Crossfade" on the selection acts on: every cut whose two clips
 * are both selected; with one selected clip (or none of the above), the cuts
 * at either end of each selected audio clip.
 */
export function crossfadeTargets(p: Project, ids: readonly Id[]): AudioCut[] {
  const sel = new Set(ids)
  const cuts = audioCuts(p)
  const both = cuts.filter((c) => sel.has(c.fromClipId) && sel.has(c.toClipId))
  if (both.length) return both
  return cuts.filter((c) => sel.has(c.fromClipId) || sel.has(c.toClipId))
}

/** Is there a crossfade between these two clips? */
export function crossfadeBetween(p: Project, fromClipId: Id, toClipId: Id): Id | null {
  return Object.values(p.transitions).find((t) => t.fromClipId === fromClipId && t.toClipId === toClipId)?.id ?? null
}

/**
 * Crossfade two touching audio clips on one audio track (equal power, centred
 * on the cut, clamped by the shorter clip). Replaces the length of an existing
 * crossfade there. Returns the transition id.
 */
export function setAudioCrossfade(p: Project, fromClipId: Id, toClipId: Id, duration: Micros = DEFAULT_AUDIO_CROSSFADE): Id {
  const a = p.clips[fromClipId]
  const b = p.clips[toClipId]
  if (!isAudioTrackClip(p, a) || !isAudioTrackClip(p, b)) throw new TimelineError('Crossfades join two audio clips on an audio track')
  if (a.trackId !== b.trackId || clipEnd(a) !== b.start) throw new TimelineError('The two audio clips must touch on one track')
  if (p.tracks.find((t) => t.id === a.trackId)?.locked) throw new TimelineError('Unlock the track first')
  if (!Number.isFinite(duration) || duration <= 0) throw new TimelineError('Enter a crossfade length above 0')
  const d = clampTransitionDuration(p, fromClipId, toClipId, duration)
  const existing = crossfadeBetween(p, fromClipId, toClipId)
  if (existing) {
    p.transitions[existing].type = 'cross-dissolve'
    p.transitions[existing].duration = d
    return existing
  }
  const id = createId('trn')
  p.transitions[id] = { id, type: 'cross-dissolve', trackId: a.trackId, fromClipId, toClipId, duration: d }
  return id
}

/** Crossfade every target cut of the selection. Throws when there is none. Returns the transition ids. */
export function crossfadeSelection(p: Project, ids: readonly Id[], duration: Micros = DEFAULT_AUDIO_CROSSFADE): Id[] {
  const cuts = crossfadeTargets(p, ids)
  if (!cuts.length) throw new TimelineError('Select an audio clip that touches another one on its track')
  return cuts.map((c) => setAudioCrossfade(p, c.fromClipId, c.toClipId, duration))
}

/** Is the track an audio track (its transitions are audio crossfades)? */
export function isAudioCrossfade(p: Project, transitionId: Id): boolean {
  const tr = p.transitions[transitionId]
  return !!tr && p.tracks.find((t) => t.id === tr.trackId)?.kind === 'audio'
}
