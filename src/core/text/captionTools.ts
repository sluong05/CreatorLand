/**
 * Caption track tools: replacing old captions when regenerating, editing a
 * cue's start / end from the caption list, linked caption positions, and the
 * automatic keyword highlight. Each function mutates a project draft (run it
 * inside `editorStore.apply`) so it is one undo step.
 */
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import type { Micros } from '../model/time'
import type { CaptionWord, Id, Project, TextClip, Track } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, deleteClips, removeTrack } from '../timeline/operations'
import { isSubtitleTrack, subtitleTracks } from './subtitles'
import { contentWords, estimateWords, sanitizeWords, wordsForText } from './words'

// ---------------------------------------------------------------------------
// TX-035: replace existing captions
// ---------------------------------------------------------------------------

/**
 * Delete the captions on existing subtitle tracks that overlap [start, end)
 * (the span being re-captioned); subtitle tracks left empty are removed.
 * Locked tracks are kept. Returns how many captions were removed.
 */
export function clearCaptionsInRange(p: Project, range: { start: Micros; end: Micros }): number {
  let n = 0
  for (const t of [...subtitleTracks(p)]) {
    if (t.locked) continue
    const ids = clipsOnTrack(p, t.id)
      .filter((c) => c.start < range.end && clipEnd(c) > range.start)
      .map((c) => c.id)
    if (ids.length) {
      deleteClips(p, ids)
      n += ids.length
    }
    if (!clipsOnTrack(p, t.id).length) removeTrack(p, t.id)
  }
  return n
}

// ---------------------------------------------------------------------------
// TX-038: cue timing from the caption list
// ---------------------------------------------------------------------------

/**
 * Set a cue's start and/or end (timeline µs). Times are clamped so the cue
 * never overlaps its neighbours on the track and keeps the minimum length.
 * Word timing stays on the timeline: words are re-based to the new start and
 * squeezed into the new span.
 */
export function setCueTiming(p: Project, clipId: Id, times: { start?: Micros; end?: Micros }): { start: Micros; end: Micros } {
  const c = p.clips[clipId]
  if (!c) throw new TimelineError('Caption not found')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  const others = clipsOnTrack(p, c.trackId).filter((o) => o.id !== c.id)
  const prevEnd = Math.max(0, ...others.filter((o) => o.start < c.start).map(clipEnd))
  const nextStart = Math.min(Number.MAX_SAFE_INTEGER, ...others.filter((o) => o.start >= clipEnd(c)).map((o) => o.start))
  const oldStart = c.start
  const oldEnd = clipEnd(c)
  let start = Math.round(times.start ?? oldStart)
  let end = Math.round(times.end ?? oldEnd)
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new TimelineError('Enter a valid time')
  start = Math.max(prevEnd, Math.min(start, nextStart - MIN_CLIP_DURATION))
  end = Math.min(nextStart, Math.max(end, start + MIN_CLIP_DURATION))
  if (end - start < MIN_CLIP_DURATION) throw new TimelineError('No room for the caption there')
  if (start === oldStart && end === oldEnd) return { start, end }
  c.start = start
  c.duration = end - start
  if (c.type === 'text' && c.text.words?.length) {
    const delta = start - oldStart
    const dur = c.duration
    const moved = c.text.words.map((w) => ({ ...w, start: Math.max(0, Math.min(dur, w.start - delta)), end: Math.max(0, Math.min(dur, w.end - delta)) }))
    const words = sanitizeWords(moved)
    // Words pushed out of the new span would collapse to nothing: spread the caption again instead.
    const collapsed = words.some((w) => w.end <= w.start)
    c.text.words = collapsed || words.length !== contentWords(c.text.content).length ? keepEmphasis(estimateWords(c.text.content, 0, dur), c.text.words) : words
  }
  return { start, end }
}

function keepEmphasis(next: CaptionWord[], old: readonly CaptionWord[]): CaptionWord[] {
  return next.map((w, i) => (old[i]?.emphasis ? { ...w, emphasis: true } : w))
}

// ---------------------------------------------------------------------------
// TX-055: linked caption positions
// ---------------------------------------------------------------------------

/** Caption positions are linked on subtitle tracks unless the track turned it off. */
export function captionPositionsLinked(t: Track | undefined): boolean {
  return isSubtitleTrack(t) && t!.linkCaptionPositions !== false
}

/**
 * After a cue was moved from (oldX, oldY) on the canvas, move every other cue
 * on its (linked) subtitle track by the same amount. Keyframed positions are
 * shifted key by key. Returns how many other cues moved.
 */
export function propagateCaptionMove(p: Project, clipId: Id, dx: number, dy: number): number {
  const c = p.clips[clipId]
  if (!c || c.type !== 'text' || (dx === 0 && dy === 0)) return 0
  if (!captionPositionsLinked(getTrack(p, c.trackId))) return 0
  let n = 0
  for (const o of clipsOnTrack(p, c.trackId)) {
    if (o.id === c.id || o.type !== 'text') continue
    o.visual.transform.x += dx
    o.visual.transform.y += dy
    for (const k of o.keyframes['visual.transform.x'] ?? []) k.value += dx
    for (const k of o.keyframes['visual.transform.y'] ?? []) k.value += dy
    n++
  }
  return n
}

/** Put every caption on the track at the same position (that of `clipId`, or the given one). */
export function setCaptionTrackPosition(p: Project, trackId: Id, pos: { x: number; y: number }): number {
  if (getTrack(p, trackId)?.locked) throw new TimelineError('Track is locked')
  let n = 0
  for (const o of clipsOnTrack(p, trackId)) {
    if (o.type !== 'text') continue
    o.visual.transform.x = pos.x
    o.visual.transform.y = pos.y
    delete o.keyframes['visual.transform.x']
    delete o.keyframes['visual.transform.y']
    n++
  }
  return n
}

/**
 * Platform safe areas (fractions of the canvas) kept clear of app buttons and
 * captions overlays on vertical-video platforms. Original approximations of
 * where platform UI usually sits; used for the preview guide and "Move into
 * safe area".
 */
export const SAFE_AREAS: { id: string; label: string; top: number; bottom: number; left: number; right: number }[] = [
  { id: 'none', label: 'Off', top: 0, bottom: 0, left: 0, right: 0 },
  { id: 'vertical-short', label: 'Vertical shorts', top: 0.12, bottom: 0.2, left: 0.06, right: 0.16 },
  { id: 'vertical-reels', label: 'Vertical reels', top: 0.14, bottom: 0.24, left: 0.06, right: 0.12 },
  { id: 'landscape', label: 'Landscape (title safe)', top: 0.1, bottom: 0.1, left: 0.1, right: 0.1 }
]

/** Y (fraction) for captions sitting just above the bottom of a safe area. */
export function safeCaptionY(areaId: string): number {
  const a = SAFE_AREAS.find((s) => s.id === areaId)
  if (!a || a.id === 'none') return 0.88
  return Math.max(0.5, 1 - a.bottom - 0.04)
}

// ---------------------------------------------------------------------------
// TX-044: automatic keyword highlight
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set(
  (
    'a an the and or but if then so of to in on at by for with from up down out over under again into onto off about as is are was were be been being am do does did done have has had having ' +
    'i me my mine we us our ours you your yours he him his she her hers it its they them their theirs this that these those there here what which who whom whose when where why how ' +
    'not no nor very just also too can could will would shall should may might must than such only own same both each few more most other some any all every ' +
    'gonna wanna yeah okay ok oh um uh like really actually basically literally get got go going went come came make made know think say said see one thing things lot well right now'
  ).split(/\s+/)
)

function bare(word: string): string {
  return word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

export interface KeywordOptions {
  /** Words or phrases always highlighted (case-insensitive). */
  keywords?: readonly string[]
  /** Highlight at most this many words per caption (default 2). */
  perCaption?: number
}

/**
 * Pick the important words of one caption: the user's keywords first, then
 * numbers, then the longest non-stop-words (proper nouns get a bonus, words
 * rare across the whole track get a bonus). Returns word indices.
 */
export function pickKeywords(words: readonly string[], opts: KeywordOptions = {}, frequency?: ReadonlyMap<string, number>): number[] {
  const limit = Math.max(0, opts.perCaption ?? 2)
  const forced = new Set((opts.keywords ?? []).map(bare).filter(Boolean))
  const scored: { i: number; score: number }[] = []
  words.forEach((w, i) => {
    const b = bare(w)
    if (!b) return
    if (forced.has(b)) return scored.push({ i, score: 1000 })
    if (/\d/.test(b)) return scored.push({ i, score: 500 + b.length })
    if (STOP_WORDS.has(b) || [...b].length < 4) return
    let score = [...b].length
    if (i > 0 && /^\p{Lu}/u.test(w.replace(/^[^\p{L}]+/u, ''))) score += 4
    const f = frequency?.get(b) ?? 1
    if (f <= 1) score += 2
    else if (f >= 4) score -= 3
    scored.push({ i, score })
  })
  scored.sort((a, b) => b.score - a.score || a.i - b.i)
  const forcedCount = scored.filter((s) => s.score >= 1000).length
  return scored
    .slice(0, Math.max(limit, forcedCount))
    .map((s) => s.i)
    .sort((a, b) => a - b)
}

/**
 * Mark keywords on every caption of `trackId` (or only `clipIds`): replaces
 * earlier automatic marks. Sets the highlight colour when given. Returns how
 * many words were marked.
 */
export function highlightKeywords(p: Project, trackId: Id, opts: KeywordOptions & { color?: string; clipIds?: readonly Id[] } = {}): number {
  const track = getTrack(p, trackId)
  if (!track) throw new TimelineError('Track not found')
  if (track.locked) throw new TimelineError('Track is locked')
  const only = opts.clipIds ? new Set(opts.clipIds) : null
  const clips = clipsOnTrack(p, trackId).filter((c): c is TextClip => c.type === 'text' && (!only || only.has(c.id)))
  const freq = new Map<string, number>()
  for (const c of clipsOnTrack(p, trackId)) if (c.type === 'text') for (const w of contentWords(c.text.content)) freq.set(bare(w), (freq.get(bare(w)) ?? 0) + 1)
  let n = 0
  for (const c of clips) {
    const words = wordsForText(c.text, c.duration).map((w) => ({ text: w.text, start: w.start, end: w.end }))
    const picked = new Set(pickKeywords(words.map((w) => w.text), opts, freq))
    c.text.words = words.map((w, i) => (picked.has(i) ? { ...w, emphasis: true } : w))
    if (opts.color) c.text.emphasisColor = opts.color
    n += picked.size
  }
  return n
}

/** Remove every keyword mark on the track (or only `clipIds`). */
export function clearKeywords(p: Project, trackId: Id, clipIds?: readonly Id[]): number {
  const only = clipIds ? new Set(clipIds) : null
  let n = 0
  for (const c of clipsOnTrack(p, trackId)) {
    if (c.type !== 'text' || (only && !only.has(c.id)) || !c.text.words) continue
    c.text.words = c.text.words.map((w) => {
      if (!w.emphasis) return w
      n++
      const { emphasis: _e, ...rest } = w
      return rest
    })
  }
  return n
}

/** Toggle one word's keyword mark (clicking a word in the timing list). */
export function toggleKeyword(p: Project, clipId: Id, index: number): boolean {
  const c = p.clips[clipId]
  if (!c || c.type !== 'text') throw new TimelineError('Select a caption first')
  const words = wordsForText(c.text, c.duration).map((w) => ({ ...w }))
  const w = words[index]
  if (!w) throw new TimelineError('No such word')
  if (w.emphasis) delete w.emphasis
  else w.emphasis = true
  c.text.words = words
  return !!w.emphasis
}
