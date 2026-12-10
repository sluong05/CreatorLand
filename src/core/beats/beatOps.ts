/**
 * Beat sync on the timeline: beats detected in a music file (MediaAsset.beats,
 * source times) are mapped through the clip's trim / speed / ramp / reverse to
 * timeline times, then used as markers, snap points, and to cut clips on the beat.
 */
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import type { Micros } from '../model/time'
import type { AudibleClip, BeatEdits, Clip, Id, MediaAsset, Marker, Project } from '../model/types'
import { createId } from '../model/ids'
import { curvedLocalAt } from '../speed/speedCurve'
import { sourceTimeAt } from '../composition/resolve'

export interface TimelineBeat {
  t: Micros
  downbeat: boolean
  /** Index into the media's detected beat list (-1 = added by hand). */
  index: number
  /** Source time of the beat (µs). */
  src?: Micros
  /** Onset strength 0..1 (AU-038). */
  strength?: number
}

/** Timeline time at which source time `srcUs` of a media clip plays, or null if outside the clip. */
export function timelineTimeForSource(clip: AudibleClip, srcUs: Micros): Micros | null {
  const span = clip.duration * clip.speed
  if (clip.type === 'video' && clip.freezeFrame) return null
  const off = clip.reverse ? clip.sourceIn + span - srcUs : srcUs - clip.sourceIn
  if (off < 0 || off > span) return null
  return Math.round(clip.start + curvedLocalAt(clip, off))
}

/** A beat of a media file in SOURCE time, after manual edits. */
export interface SourceBeat {
  src: Micros
  downbeat: boolean
  /** Index into the media's detected beat list, or -1 for a beat added by hand. */
  index: number
  /** Onset strength 0..1 (1 for hand-added beats and analyses without strengths). */
  strength?: number
}

/** Detected beats within this distance (µs) of a removed time count as removed. */
export const BEAT_EDIT_TOLERANCE: Micros = 2000

/**
 * The beats of a media file: the detected ones (`media.beats`) minus the ones
 * removed by hand, plus the ones added by hand (`media.beatEdits`), sorted.
 */
export function mediaBeats(media: MediaAsset | undefined): SourceBeat[] {
  if (!media) return []
  const edits = media.beatEdits
  const removed = edits?.removed ?? []
  const out: SourceBeat[] = []
  const beats = media.beats
  if (beats) {
    const down = new Set(beats.downbeats)
    beats.beats.forEach((src, index) => {
      if (removed.some((r) => Math.abs(r - src) <= BEAT_EDIT_TOLERANCE)) return
      out.push({ src, downbeat: down.has(index), index, strength: beats.strengths?.[index] ?? 1 })
    })
  }
  for (const src of edits?.added ?? []) out.push({ src, downbeat: false, index: -1, strength: 1 })
  return out.sort((a, b) => a.src - b.src)
}

/** True when a media file has any beats (detected or added by hand). */
export function hasBeats(media: MediaAsset | undefined): boolean {
  return mediaBeats(media).length > 0
}

/** Beats audible in a clip, in timeline order (manual beat edits included). */
export function clipBeats(p: Project, clip: Clip): TimelineBeat[] {
  if (clip.type !== 'audio' && clip.type !== 'video') return []
  return beatsInClip(clip, p.media[clip.mediaId])
}

/** `clipBeats` from the clip and its media alone (timeline drawing). */
export function beatsInClip(clip: AudibleClip, media: MediaAsset | undefined): TimelineBeat[] {
  if (!media?.beats && !media?.beatEdits?.added.length) return []
  const out: TimelineBeat[] = []
  for (const b of mediaBeats(media)) {
    const t = timelineTimeForSource(clip, b.src)
    if (t != null && t >= clip.start && t < clipEnd(clip)) out.push({ t, downbeat: b.downbeat, index: b.index, src: b.src, strength: b.strength })
  }
  return out.sort((a, b) => a.t - b.t)
}

function editsOf(m: MediaAsset): BeatEdits {
  return (m.beatEdits ??= { added: [], removed: [] })
}

/**
 * Add a beat by hand at timeline time `t` of an audible clip (AU-037). Stored on
 * the clip's media in source time, so split / trimmed / sped-up clips of the
 * same file all show it. Returns the source time, or throws when `t` is outside
 * the clip.
 */
export function addManualBeat(p: Project, clipId: Id, t: Micros): Micros {
  const c = p.clips[clipId]
  if (!c || (c.type !== 'audio' && c.type !== 'video')) throw new Error('Select an audio or video clip with sound')
  if (t < c.start || t >= clipEnd(c)) throw new Error('The playhead is not over that clip')
  if (c.type === 'video' && c.freezeFrame) throw new Error('A freeze frame has no beats')
  const m = p.media[c.mediaId]
  if (!m) throw new Error('Media not found')
  const src = sourceTimeAt(c, t, m)
  const e = editsOf(m)
  // Putting back a detected beat that was removed: just un-remove it.
  const wasRemoved = e.removed.findIndex((r) => Math.abs(r - src) <= 20_000)
  if (wasRemoved >= 0) {
    e.removed.splice(wasRemoved, 1)
    return src
  }
  if (mediaBeats(m).some((b) => Math.abs(b.src - src) <= BEAT_EDIT_TOLERANCE)) throw new Error('There is already a beat here')
  e.added.push(src)
  e.added.sort((a, b) => a - b)
  return src
}

/** Remove one beat (detected or added by hand) of a clip's media, given its source time. */
export function removeBeat(p: Project, clipId: Id, src: Micros): void {
  const c = p.clips[clipId]
  if (!c || (c.type !== 'audio' && c.type !== 'video')) throw new Error('Clip not found')
  const m = p.media[c.mediaId]
  if (!m) throw new Error('Media not found')
  const e = editsOf(m)
  const added = e.added.findIndex((a) => Math.abs(a - src) <= BEAT_EDIT_TOLERANCE)
  if (added >= 0) {
    e.added.splice(added, 1)
    return
  }
  if (!m.beats?.beats.some((b) => Math.abs(b - src) <= BEAT_EDIT_TOLERANCE)) throw new Error('No beat there')
  e.removed.push(src)
  e.removed.sort((a, b) => a - b)
}

/** Forget every manual beat edit of a clip's media. Returns the number of edits dropped. */
export function clearBeatEdits(p: Project, clipId: Id): number {
  const c = p.clips[clipId]
  if (!c || (c.type !== 'audio' && c.type !== 'video')) return 0
  const m = p.media[c.mediaId]
  const n = (m?.beatEdits?.added.length ?? 0) + (m?.beatEdits?.removed.length ?? 0)
  if (m) delete m.beatEdits
  return n
}

/**
 * The clip to put a manual beat on at timeline time `t`: a selected audible
 * clip under `t`, else one on an audio track (music), else any audible clip.
 */
export function beatTargetAt(p: Project, t: Micros, selected: readonly Id[]): AudibleClip | null {
  const audible = (c: Clip | undefined): c is AudibleClip =>
    !!c && (c.type === 'audio' || (c.type === 'video' && !c.freezeFrame && !c.audioDetached)) && c.start <= t && t < clipEnd(c) && !!p.media[c.mediaId]?.hasAudio
  const sel = selected.map((id) => p.clips[id]).find(audible)
  if (sel) return sel
  const under = Object.values(p.clips).filter(audible)
  const withBeats = under.filter((c) => hasBeats(p.media[c.mediaId]))
  const pick = (list: AudibleClip[]) => list.find((c) => c.type === 'audio') ?? list[0] ?? null
  return pick(withBeats) ?? pick(under)
}

/** All beats on the timeline from enabled clips whose media has been analysed. */
export function projectBeats(p: Project): TimelineBeat[] {
  const out: TimelineBeat[] = []
  for (const c of Object.values(p.clips)) if (c.enabled) out.push(...clipBeats(p, c))
  return out.sort((a, b) => a.t - b.t)
}

/** Beat modes (AU-038): how many beats, and how strong a beat must be. */
export type BeatDensity = 'half' | 'normal' | 'double'
export interface BeatMode {
  density?: BeatDensity
  /** 0..1: 1 keeps every beat, lower drops weak beats (onset strength below 1 − sensitivity). Bars are always kept. */
  sensitivity?: number
}

/** Does this media's analysis carry beat strengths (so sensitivity applies)? */
export function hasBeatStrengths(media: MediaAsset | undefined): boolean {
  return !!media?.beats?.strengths?.length
}

/**
 * Apply a beat mode to a clip's beats (timeline order): drop weak beats, then
 * keep every other beat ('half', counted from the first bar so bars stay) or
 * add the off-beat halfway between neighbours ('double'; not across gaps
 * longer than twice the typical beat).
 */
export function applyBeatMode(beats: readonly TimelineBeat[], mode: BeatMode = {}): TimelineBeat[] {
  const sens = Number.isFinite(mode.sensitivity) ? Math.max(0, Math.min(1, mode.sensitivity!)) : 1
  let out = beats.filter((b) => b.downbeat || (b.strength ?? 1) >= 1 - sens - 1e-9)
  if (mode.density === 'half') {
    const first = Math.max(0, out.findIndex((b) => b.downbeat))
    out = out.filter((b, i) => b.downbeat || (i - first) % 2 === 0)
  } else if (mode.density === 'double' && out.length >= 2) {
    const gaps = out.slice(1).map((b, i) => b.t - out[i].t).sort((a, b) => a - b)
    const typical = gaps[Math.floor(gaps.length / 2)]
    const more: TimelineBeat[] = []
    out.forEach((b, i) => {
      more.push(b)
      const n = out[i + 1]
      if (n && n.t - b.t <= typical * 2) more.push({ t: Math.round((b.t + n.t) / 2), downbeat: false, index: -2, strength: Math.min(b.strength ?? 1, n.strength ?? 1) / 2 })
    })
    out = more
  }
  return out
}

export const BEAT_MARKER_COLOR = '#3ec7ff'
export const BAR_MARKER_COLOR = '#ff5ca8'

/**
 * Add a marker on each beat (or each downbeat) of a clip. Existing markers
 * within 1 ms are not duplicated. Returns the number added.
 */
export function addBeatMarkers(p: Project, clipId: Id, opts: { downbeatsOnly?: boolean } & BeatMode = {}): number {
  const c = p.clips[clipId]
  if (!c) throw new Error('Clip not found')
  const beats = (opts.downbeatsOnly ? clipBeats(p, c) : applyBeatMode(clipBeats(p, c), opts)).filter((b) => !opts.downbeatsOnly || b.downbeat)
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
export function cutToBeats(p: Project, clipIds: readonly Id[], musicClipId: Id, opts: { beatsPerClip?: number; downbeatsOnly?: boolean } & BeatMode = {}): void {
  const n = Math.max(1, Math.round(opts.beatsPerClip ?? 1))
  const music = p.clips[musicClipId]
  if (!music) throw new Error('Music clip not found')
  const beats = (opts.downbeatsOnly ? clipBeats(p, music) : applyBeatMode(clipBeats(p, music), opts))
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
