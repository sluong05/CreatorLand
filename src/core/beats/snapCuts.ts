/**
 * Snap the cuts of an edit to the beat of a music clip, keeping the edit.
 *
 * `cutToBeats` lays clips out again from scratch (n beats each). This one
 * keeps the clips, their order and roughly their lengths: every cut between
 * two touching clips moves to the nearest beat with a rolling edit (the clip
 * before the cut gets longer by what the clip after it loses, or the other way
 * round), so nothing else on the timeline moves and the video ends where it
 * did. A cut moves only as far as the footage allows (a clip can't run past the
 * end of its file, start before its first frame, or shrink to nothing); when
 * the nearest beat isn't reachable the next nearest one within reach is used,
 * and a cut with no beat in reach stays where it is. Transitions on a cut stay
 * on it, and separated audio that was cut together with its video is rolled
 * with it, so it stays in sync.
 */
import { clipEnd, clipsOnTrack, getTrack, isMediaClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { AudioClip, Clip, Id, Project, Transition } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, maxDurationFor, trimClipEnd, trimClipStart } from '../timeline/operations'
import { applyBeatMode, clipBeats, type BeatMode } from './beatOps'

export interface SnapCutsOptions extends BeatMode {
  /** Use only bar lines (downbeats). */
  downbeatsOnly?: boolean
  /**
   * Furthest a cut may move (µs). Default: half the typical beat (or bar)
   * length, so every cut can reach its nearest beat.
   */
  maxShift?: Micros
  /** Only the cuts touching these clips (default: every cut on the track). */
  clipIds?: readonly Id[]
}

export interface SnapCutsResult {
  /** Cuts on the track (touching clip pairs considered). */
  cuts: number
  /** Cuts moved onto a beat. */
  moved: number
  /** Cuts that were already on a beat. */
  already: number
  /** Cuts left where they were (no beat within reach). */
  skipped: number
  /** Largest move (µs). */
  maxMove: Micros
  /** New cut times, in timeline order (moved and already-on-beat cuts). */
  onBeat: Micros[]
}

/** A cut closer than this to a beat counts as on it. */
export const ON_BEAT_TOLERANCE: Micros = 500

/** Lowest timeline time this clip's left edge can be dragged to (footage before its in-point). */
function earliestStart(c: Clip): Micros {
  if (isMediaClip(c) && c.speedCurve) return c.start // a ramp can't be extended past its start
  if ((isMediaClip(c) && !(c.type === 'video' && c.freezeFrame)) || c.type === 'compound') return c.start - Math.floor(c.sourceIn / c.speed)
  return Number.MIN_SAFE_INTEGER
}

/** Latest timeline time this clip's right edge can reach (footage after its out-point). */
function latestEnd(p: Project, c: Clip): Micros {
  if (isMediaClip(c) && c.speedCurve) return clipEnd(c) // a ramp can't be extended past its end
  const max = maxDurationFor(p, c)
  return max >= Number.MAX_SAFE_INTEGER - c.start ? Number.MAX_SAFE_INTEGER : c.start + max
}

/** Can the cut between touching clips `a` | `b` roll to `x`? */
function canRoll(p: Project, a: Clip, b: Clip, x: Micros): boolean {
  return x >= a.start + MIN_CLIP_DURATION && x <= clipEnd(b) - MIN_CLIP_DURATION && x <= latestEnd(p, a) && x >= earliestStart(b)
}

/** Rolling edit: move the cut between touching clips `a` | `b` to `x` (checked with canRoll). */
function roll(p: Project, a: Clip, b: Clip, x: Micros): void {
  if (x > b.start) {
    trimClipStart(p, b.id, x)
    trimClipEnd(p, a.id, x)
  } else if (x < b.start) {
    trimClipEnd(p, a.id, x)
    trimClipStart(p, b.id, x)
  }
  if (clipEnd(p.clips[a.id]) !== x || p.clips[b.id].start !== x) throw new TimelineError(`Couldn't move the cut between "${a.name}" and "${b.name}"`)
}

/** Separated audio of `a` and `b` that was cut at the same place, on one track. */
function linkedAudioPair(p: Project, a: Clip, b: Clip): [AudioClip, AudioClip] | null {
  const cut = clipEnd(a)
  const linked = (v: Clip) => Object.values(p.clips).filter((c): c is AudioClip => c.type === 'audio' && c.linkedClipId === v.id)
  for (const la of linked(a)) {
    if (clipEnd(la) !== cut) continue
    const lb = linked(b).find((c) => c.trackId === la.trackId && c.start === cut)
    if (lb && !getTrack(p, la.trackId)?.locked) return [la, lb]
  }
  return null
}

/**
 * Move every cut on `trackId` to the nearest reachable beat of `musicClipId`
 * (see the file comment). One project edit; throws when the music has no
 * beats or the track is locked.
 */
export function snapCutsToBeats(p: Project, trackId: Id, musicClipId: Id, opts: SnapCutsOptions = {}): SnapCutsResult {
  const track = getTrack(p, trackId)
  if (!track) throw new TimelineError('Track not found')
  if (track.locked) throw new TimelineError('Track is locked')
  const music = p.clips[musicClipId]
  if (!music) throw new TimelineError('Music clip not found')
  const all = opts.downbeatsOnly ? clipBeats(p, music).filter((b) => b.downbeat) : applyBeatMode(clipBeats(p, music), opts)
  const beats = all.map((b) => b.t)
  if (beats.length < 2) throw new TimelineError('No beats found in the music yet. Run "Detect beats" first.')
  const gaps = beats
    .slice(1)
    .map((t, i) => t - beats[i])
    .sort((x, y) => x - y)
  const typical = gaps[Math.floor(gaps.length / 2)]
  const maxShift = Math.max(0, opts.maxShift ?? Math.ceil(typical / 2) + 1)
  const only = opts.clipIds ? new Set(opts.clipIds) : null

  const saved: Transition[] = Object.values(p.transitions).map((t) => ({ ...t }))
  const clips = clipsOnTrack(p, trackId).filter((c) => c.id !== musicClipId)
  const res: SnapCutsResult = { cuts: 0, moved: 0, already: 0, skipped: 0, maxMove: 0, onBeat: [] }
  for (let i = 0; i + 1 < clips.length; i++) {
    const a = p.clips[clips[i].id]
    const b = p.clips[clips[i + 1].id]
    const cut = clipEnd(a)
    if (cut !== b.start) continue // a gap: not a cut
    if (only && !only.has(a.id) && !only.has(b.id)) continue
    res.cuts++
    const audio = linkedAudioPair(p, a, b)
    const near = beats.filter((t) => Math.abs(t - cut) <= maxShift).sort((x, y) => Math.abs(x - cut) - Math.abs(y - cut))
    if (near.length && Math.abs(near[0] - cut) <= ON_BEAT_TOLERANCE) {
      res.already++
      res.onBeat.push(cut)
      continue
    }
    const x = near.find((t) => canRoll(p, a, b, t) && (!audio || canRoll(p, audio[0], audio[1], t)))
    if (x === undefined) {
      res.skipped++
      continue
    }
    roll(p, a, b, x)
    if (audio) roll(p, p.clips[audio[0].id], p.clips[audio[1].id], x)
    res.moved++
    res.maxMove = Math.max(res.maxMove, Math.abs(x - cut))
    res.onBeat.push(x)
  }
  // Trims drop transitions while the clips briefly don't touch: put back the ones whose clips touch again.
  for (const t of saved) {
    if (p.transitions[t.id]) continue
    const a = p.clips[t.fromClipId]
    const b = p.clips[t.toClipId]
    if (!a || !b || a.trackId !== b.trackId || clipEnd(a) !== b.start) continue
    p.transitions[t.id] = { ...t, trackId: a.trackId, duration: Math.max(MIN_CLIP_DURATION, Math.min(t.duration, a.duration, b.duration)) }
  }
  return res
}

/**
 * The music clip to sync to: the selected audible clip with beats, else the
 * audio-track clip with beats that overlaps `trackId`'s clips the most.
 */
export function musicClipFor(p: Project, trackId: Id | null, selected: readonly Id[] = []): Clip | null {
  const hasBeats = (c: Clip | undefined): c is Clip => !!c && (c.type === 'audio' || c.type === 'video') && clipBeats(p, c).length >= 2
  const sel = selected.map((id) => p.clips[id]).find((c) => hasBeats(c) && c.type === 'audio')
  if (sel) return sel
  const onTrack = trackId ? clipsOnTrack(p, trackId) : []
  const overlap = (m: Clip) => onTrack.reduce((s, c) => s + Math.max(0, Math.min(clipEnd(c), clipEnd(m)) - Math.max(c.start, m.start)), 0)
  const music = Object.values(p.clips).filter((c) => c.type === 'audio' && c.trackId !== trackId && hasBeats(c))
  music.sort((x, y) => overlap(y) - overlap(x) || x.start - y.start)
  return music[0] ?? null
}

/**
 * The track whose cuts to snap: the track of the selected clips (if they're
 * all on one visual track), else the main video track with the most cuts.
 */
export function cutTrackFor(p: Project, selected: readonly Id[] = []): Id | null {
  const sel = selected.map((id) => p.clips[id]).filter((c): c is Clip => !!c && c.type !== 'audio')
  if (sel.length && sel.every((c) => c.trackId === sel[0].trackId)) return sel[0].trackId
  let best: Id | null = null
  let bestCuts = 0
  for (const t of p.tracks) {
    if (t.kind !== 'video' || t.locked) continue
    const cs = clipsOnTrack(p, t.id)
    const cuts = cs.filter((c, i) => i > 0 && clipEnd(cs[i - 1]) === c.start).length
    if (cuts > bestCuts) {
      best = t.id
      bestCuts = cuts
    }
  }
  return best
}
