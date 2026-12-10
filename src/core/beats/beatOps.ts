/**
 * Beat sync on the timeline: beats detected in a music file (MediaAsset.beats,
 * source times) are mapped through the clip's trim / speed / ramp / reverse to
 * timeline times, then used as markers, snap points, and to cut clips on the beat.
 */
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import type { Micros } from '../model/time'
import type { AudibleClip, Clip, Id, Marker, Project } from '../model/types'
import { createId } from '../model/ids'
import { curvedLocalAt } from '../speed/speedCurve'

export interface TimelineBeat {
  t: Micros
  downbeat: boolean
  /** Index into the media's beat list. */
  index: number
}

/** Timeline time at which source time `srcUs` of a media clip plays, or null if outside the clip. */
export function timelineTimeForSource(clip: AudibleClip, srcUs: Micros): Micros | null {
  const span = clip.duration * clip.speed
  if (clip.type === 'video' && clip.freezeFrame) return null
  const off = clip.reverse ? clip.sourceIn + span - srcUs : srcUs - clip.sourceIn
  if (off < 0 || off > span) return null
  return Math.round(clip.start + curvedLocalAt(clip, off))
}

/** Beats audible in a clip, in timeline order. */
export function clipBeats(p: Project, clip: Clip): TimelineBeat[] {
  if (clip.type !== 'audio' && clip.type !== 'video') return []
  const beats = p.media[clip.mediaId]?.beats
  if (!beats) return []
  const down = new Set(beats.downbeats)
  const out: TimelineBeat[] = []
  beats.beats.forEach((src, index) => {
    const t = timelineTimeForSource(clip, src)
    if (t != null && t >= clip.start && t < clipEnd(clip)) out.push({ t, downbeat: down.has(index), index })
  })
  return out.sort((a, b) => a.t - b.t)
}

/** All beats on the timeline from enabled clips whose media has been analysed. */
export function projectBeats(p: Project): TimelineBeat[] {
  const out: TimelineBeat[] = []
  for (const c of Object.values(p.clips)) if (c.enabled) out.push(...clipBeats(p, c))
  return out.sort((a, b) => a.t - b.t)
}

export const BEAT_MARKER_COLOR = '#3ec7ff'
export const BAR_MARKER_COLOR = '#ff5ca8'

/**
 * Add a marker on each beat (or each downbeat) of a clip. Existing markers
 * within 1 ms are not duplicated. Returns the number added.
 */
export function addBeatMarkers(p: Project, clipId: Id, opts: { downbeatsOnly?: boolean } = {}): number {
  const c = p.clips[clipId]
  if (!c) throw new Error('Clip not found')
  const beats = clipBeats(p, c).filter((b) => !opts.downbeatsOnly || b.downbeat)
  if (beats.length === 0) throw new Error('No beats detected in this clip yet. Run "Detect beats" first.')
  let added = 0
  for (const b of beats) {
    if (p.markers.some((m) => Math.abs(m.time - b.t) <= 1000)) continue
    const m: Marker = { id: createId('mrk'), time: b.t, label: b.downbeat ? 'Bar' : 'Beat', color: b.downbeat ? BAR_MARKER_COLOR : BEAT_MARKER_COLOR }
    p.markers.push(m)
    added++
  }
  p.markers.sort((a, b) => a.time - b.time)
  return added
}

/** Remove markers created by addBeatMarkers. */
export function clearBeatMarkers(p: Project): number {
  const before = p.markers.length
  p.markers = p.markers.filter((m) => !((m.label === 'Beat' && m.color === BEAT_MARKER_COLOR) || (m.label === 'Bar' && m.color === BAR_MARKER_COLOR)))
  return before - p.markers.length
}

function maxDuration(p: Project, c: Clip): Micros {
  if (c.type === 'image' || c.type === 'text' || c.type === 'shape' || c.type === 'adjustment') return Number.MAX_SAFE_INTEGER
  if (c.type === 'video' && c.freezeFrame) return Number.MAX_SAFE_INTEGER
  if (c.type === 'compound') return Number.MAX_SAFE_INTEGER
  if (c.speedCurve) return c.duration // ramps can't be extended
  const m = p.media[c.mediaId]
  return m ? Math.floor((m.duration - c.sourceIn) / c.speed) : Number.MAX_SAFE_INTEGER
}

/**
 * Cut clips to the beat: lay the given clips (one track, in timeline order)
 * back to back starting on the first beat at or after the first clip's start,
 * each lasting `beatsPerClip` beats (or the longest whole multiple of beats its
 * media allows, at least one beat; a clip too short for even one beat keeps its
 * length and the next clip starts on the following beat). Uses the beats of
 * `musicClipId`. Clips are trimmed at their end only, so each keeps its in-point.
 */
export function cutToBeats(p: Project, clipIds: readonly Id[], musicClipId: Id, opts: { beatsPerClip?: number; downbeatsOnly?: boolean } = {}): void {
  const n = Math.max(1, Math.round(opts.beatsPerClip ?? 1))
  const music = p.clips[musicClipId]
  if (!music) throw new Error('Music clip not found')
  const beats = clipBeats(p, music)
    .filter((b) => !opts.downbeatsOnly || b.downbeat)
    .map((b) => b.t)
  if (beats.length < 2) throw new Error('No beats detected in the music yet. Run "Detect beats" first.')
  const clips = clipIds.map((id) => p.clips[id]).filter((c): c is Clip => !!c && c.id !== musicClipId)
  if (clips.length === 0) throw new Error('Select the clips to cut to the beat')
  const trackId = clips[0].trackId
  if (clips.some((c) => c.trackId !== trackId)) throw new Error('Select clips on one track')
  if (getTrack(p, trackId)?.locked) throw new Error('Track is locked')
  clips.sort((a, b) => a.start - b.start)
  let bi = beats.findIndex((t) => t >= clips[0].start)
  if (bi < 0) throw new Error('The clips start after the last beat')
  const layout: { c: Clip; start: Micros; duration: Micros }[] = []
  for (const c of clips) {
    const start = beats[bi]
    const max = maxDuration(p, c)
    let k = n
    while (k > 1 && (bi + k >= beats.length || beats[bi + k] - start > max)) k--
    let end: Micros
    if (bi + k < beats.length && beats[bi + k] - start <= max) end = beats[bi + k]
    else if (bi + 1 >= beats.length) end = start + Math.min(c.duration, max) // past the last beat: keep length
    else {
      // Shorter than one beat: keep its length, next clip starts on the following beat.
      end = start + Math.min(c.duration, max)
      k = 1
    }
    layout.push({ c, start, duration: Math.max(1000, end - start) })
    bi = Math.min(beats.length - 1, bi + k)
  }
  // Check against the other clips on the track.
  const moving = new Set(clips.map((c) => c.id))
  const others = clipsOnTrack(p, trackId).filter((o) => !moving.has(o.id))
  for (const l of layout)
    for (const o of others)
      if (l.start < clipEnd(o) && o.start < l.start + l.duration) throw new Error(`"${o.name}" is in the way. Move it or put the clips on their own track.`)
  for (const l of layout) {
    const c = p.clips[l.c.id]
    if (c.duration !== l.duration) {
      for (const [path, keys] of Object.entries(c.keyframes)) c.keyframes[path] = keys.filter((k) => k.time <= l.duration)
    }
    c.start = l.start
    c.duration = l.duration
  }
  // Transitions between clips that no longer touch are dropped.
  for (const [id, tr] of Object.entries(p.transitions)) {
    const a = p.clips[tr.fromClipId]
    const b = p.clips[tr.toClipId]
    if (!a || !b || a.start + a.duration !== b.start) delete p.transitions[id]
  }
}
