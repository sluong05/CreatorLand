/**
 * Ripple-remove time spans from the timeline: the shared cut used by remove
 * silences, transcript editing and filler-word removal.
 *
 * `rippleRemoveSpans(p, spans, trackIds)` removes each timeline span [a, b)
 * from every listed track and closes the gap, so later clips on those tracks
 * move left by (b − a). Media clips (video/audio) are split at the span edges
 * and the middle piece is deleted (each piece keeps its own source range, so
 * speed, reverse and speed curves stay exact). Text, shape and image clips are
 * shortened instead of split into identical pieces; a caption loses exactly
 * the words said inside the span (its content and word timing follow), so
 * captions stay in sync with the cut video.
 *
 * `cutTracksFor(p, clipId)` is the set of tracks a cut of one clip should
 * touch: the clip's track, the tracks of its separated audio (or of the video
 * the audio came from), of clips grouped with it, and the subtitle tracks.
 */
import { runsAfterWordRemoval } from '../text/runs'
import { createId } from '../model/ids'
import { sliceKeyframes } from '../model/keyframes'
import { clipEnd, clipsOnTrack, getTrack, isMediaClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { AudioClip, CaptionWord, Clip, Id, KeyframeMap, Project, TextClip } from '../model/types'
import { contentWords, wordsForText } from '../text/words'
import { MIN_CLIP_DURATION, TimelineError, pruneTransitions, splitClip } from './operations'

/** A timeline time span [start, end) in µs. */
export type Span = [Micros, Micros]

/** Sort, merge overlapping/touching spans, clamp at 0 and drop spans shorter than `min`. */
export function normalizeSpans(spans: readonly Span[], min: Micros = MIN_CLIP_DURATION): Span[] {
  const sorted = spans
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
    .map(([a, b]) => [Math.max(0, Math.round(a)), Math.round(b)] as Span)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  const out: Span[] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else out.push(s)
  }
  return out.filter(([a, b]) => b - a >= min)
}

export interface CutScopeOptions {
  /** Also cut subtitle tracks (keeps captions in sync). Default true. */
  captions?: boolean
  /** Cut every unlocked track (locked tracks are left alone). Default false. */
  allTracks?: boolean
}

/** Audio clips separated from a video clip. */
function linkedAudio(p: Project, videoId: Id): AudioClip[] {
  return Object.values(p.clips).filter((c): c is AudioClip => c.type === 'audio' && c.linkedClipId === videoId)
}

/** Tracks a cut of `clipId` touches (top-first order). */
export function cutTracksFor(p: Project, clipId: Id, opts: CutScopeOptions = {}): Id[] {
  const clip = p.clips[clipId]
  if (!clip) throw new TimelineError('Clip not found')
  if (opts.allTracks) return p.tracks.filter((t) => !t.locked).map((t) => t.id)
  const ids = new Set<Id>([clip.trackId])
  const video = clip.type === 'audio' && clip.linkedClipId ? p.clips[clip.linkedClipId] : clip.type === 'video' ? clip : null
  if (video) {
    ids.add(video.trackId)
    for (const a of linkedAudio(p, video.id)) ids.add(a.trackId)
  }
  if (clip.groupId) for (const c of Object.values(p.clips)) if (c.groupId === clip.groupId) ids.add(c.trackId)
  if (opts.captions !== false) for (const t of p.tracks) if (t.kind === 'text' && t.subtitles) ids.add(t.id)
  return p.tracks.filter((t) => ids.has(t.id)).map((t) => t.id)
}

/** Remove whitespace-separated words (by index) from text, keeping the other spacing and line breaks. */
export function removeContentWords(content: string, remove: ReadonlySet<number>): string {
  if (!remove.size) return content
  let out = ''
  let i = 0
  let pendingSpace = ''
  const re = /(\s*)(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content))) {
    const [, space, word] = m
    if (remove.has(i++)) {
      // Keep the strongest separator (a line break wins over a space) for the next kept word.
      if (space.includes('\n') && !pendingSpace.includes('\n')) pendingSpace = space
      else if (!pendingSpace) pendingSpace = space
      continue
    }
    const sep = out ? (pendingSpace.includes('\n') ? pendingSpace : space || pendingSpace) : ''
    out += sep + word
    pendingSpace = ''
  }
  return out
}

/** Join keyframes of [0, la] and [lb, dur] of a clip into one map for the shortened clip. */
function collapseKeyframes(map: KeyframeMap, la: Micros, lb: Micros, dur: Micros): KeyframeMap {
  if (!Object.keys(map).length) return map
  const left = la > 0 ? sliceKeyframes(map, 0, la) : {}
  const right = lb < dur ? sliceKeyframes(map, lb, dur) : {}
  const out: KeyframeMap = {}
  for (const path of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const r = (right[path] ?? []).map((k) => ({ ...k, time: k.time + la }))
    const l = (left[path] ?? []).filter((k) => !r.some((x) => x.time === k.time))
    const keys = [...l, ...r].sort((x, y) => x.time - y.time)
    if (keys.length) out[path] = keys.map((k) => ({ ...k, id: k.id || createId('kf') }))
  }
  return out
}

/**
 * Remove clip-local [la, lb) from a non-media clip by shortening it. Captions
 * lose the words whose middle falls inside; later words move left. Returns
 * false when nothing worth keeping is left (the caller deletes the clip).
 */
function collapseClip(c: Clip, la: Micros, lb: Micros): boolean {
  const cut = lb - la
  const dur = c.duration - cut
  if (dur < MIN_CLIP_DURATION) return false
  if (c.type === 'text') {
    const t = c.text
    const hadWords = !!t.words?.length
    const n = contentWords(t.content).length
    if (n > 0) {
      const words = wordsForText(t, c.duration)
      const remove = new Set<number>()
      const kept: CaptionWord[] = []
      words.forEach((w, i) => {
        const mid = (w.start + w.end) / 2
        if (mid >= la && mid < lb) {
          remove.add(i)
          return
        }
        if (mid < la) kept.push({ text: w.text, start: w.start, end: Math.min(w.end, la) })
        else kept.push({ text: w.text, start: Math.max(w.start, lb) - cut, end: w.end - cut })
      })
      if (remove.size === words.length) return false
      if (remove.size) {
        const before = t.content
        t.content = removeContentWords(t.content, remove)
        if (t.runs?.length) {
          const runs = runsAfterWordRemoval(before, t.runs, remove, t.content)
          if (runs.length) t.runs = runs
          else delete t.runs
        }
      }
      // Only clips that had (or animate) word timing keep it; plain text stays plain.
      if (hadWords || remove.size) t.words = kept.map((w) => ({ ...w, start: Math.max(0, Math.min(dur, w.start)), end: Math.max(0, Math.min(dur, w.end)) }))
      if (!hadWords && !t.wordStyle) delete t.words
    }
  }
  c.keyframes = collapseKeyframes(c.keyframes, la, lb, c.duration)
  c.duration = dur
  return true
}

export interface RippleCutResult {
  /** Total time removed from the timeline (µs). */
  removed: Micros
  /** Spans actually cut (timeline µs, before rippling). */
  spans: Span[]
}

/**
 * Remove `spans` (timeline µs) from the listed tracks and close the gaps.
 * One call = one undo step when run inside `apply`. Locked tracks throw.
 */
export function rippleRemoveSpans(p: Project, spans: readonly Span[], trackIds: readonly Id[]): RippleCutResult {
  const tracks = [...new Set(trackIds)].map((id) => {
    const t = getTrack(p, id)
    if (!t) throw new TimelineError(`Track ${id} not found`)
    return t
  })
  const cuts = normalizeSpans(spans)
  if (!cuts.length) throw new TimelineError('Nothing to cut')
  for (const t of tracks) {
    if (t.locked && clipsOnTrack(p, t.id).some((c) => cuts.some(([a]) => clipEnd(c) > a))) throw new TimelineError(`Track "${t.name}" is locked`)
  }
  // Remember which video every media piece came from, to re-link separated audio afterwards.
  const origin = new Map<Id, Id>()
  for (const c of Object.values(p.clips)) if (c.type === 'video') origin.set(c.id, c.id)
  let removed = 0
  // Last span first, so earlier spans keep their timeline positions.
  for (const [a, b] of [...cuts].reverse()) {
    const len = b - a
    for (const t of tracks) {
      const clips = clipsOnTrack(p, t.id)
      const moved = new Set<Id>()
      for (const c0 of clips) {
        const s = c0.start
        const e = clipEnd(c0)
        if (e <= a || s >= b) continue
        if (!isMediaClip(c0)) {
          const la = Math.max(0, a - s)
          const lb = Math.min(c0.duration, b - s)
          if (collapseClip(c0, la, lb)) {
            if (s >= a) c0.start = a
            moved.add(c0.id)
          } else delete p.clips[c0.id]
          continue
        }
        // Media: split at the span edges and drop the middle.
        let mid: Id = c0.id
        if (a - s >= MIN_CLIP_DURATION) {
          const r = splitClip(p, c0.id, a)
          if (r) {
            mid = r[1]
            if (origin.has(c0.id)) origin.set(mid, origin.get(c0.id)!)
          }
        }
        const m = p.clips[mid]
        if (e - b >= MIN_CLIP_DURATION && m) {
          const r = splitClip(p, mid, b)
          if (r && origin.has(c0.id)) origin.set(r[1], origin.get(c0.id)!)
        }
        delete p.clips[mid]
      }
      for (const c of clipsOnTrack(p, t.id)) if (!moved.has(c.id) && c.start >= b) c.start -= len
    }
    removed += len
  }
  relinkAudio(p, origin)
  pruneTransitions(p)
  return { removed, spans: cuts }
}

/** Point separated audio pieces at the video piece (from the same original) they overlap most. */
function relinkAudio(p: Project, origin: Map<Id, Id>): void {
  const byOrigin = new Map<Id, Clip[]>()
  for (const [piece, orig] of origin) {
    const c = p.clips[piece]
    if (c) byOrigin.set(orig, [...(byOrigin.get(orig) ?? []), c])
  }
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'audio' || !c.linkedClipId) continue
    const orig = origin.get(c.linkedClipId)
    if (!orig) continue
    const pieces = byOrigin.get(orig) ?? []
    let best: Clip | null = null
    let bestOverlap = 0
    for (const v of pieces) {
      const o = Math.min(clipEnd(v), clipEnd(c)) - Math.max(v.start, c.start)
      if (o > bestOverlap) {
        bestOverlap = o
        best = v
      }
    }
    if (best) c.linkedClipId = best.id
    else if (!p.clips[c.linkedClipId]) c.linkedClipId = pieces[0]?.id ?? null
  }
}
