/**
 * Auto captions: turn speech-recognition output into readable subtitle cues.
 *
 * The recognizer (Whisper, run locally in the AI worker) returns segments with
 * start/end times in seconds relative to the audio it was given. These pure
 * functions clean the text, split long segments into short readable cues and
 * map them onto the timeline for the clip the audio came from. Captions are
 * ordinary subtitle clips on their own subtitle track (`insertCaptionTrack`).
 */
import { clipEnd } from '../model/queries'
import { curvedLocalAt } from '../speed/speedCurve'
import { secondsToUs, type Micros } from '../model/time'
import type { Id, MediaClip, Project } from '../model/types'
import { TimelineError } from '../timeline/operations'
import { importSubtitleCues } from '../text/subtitles'
import { applyCaptionStyle, contentWords, estimateWords, sanitizeWords, type CaptionStylePreset } from '../text/words'

/** One recognized word (seconds, like its segment). */
export interface SpeechWord {
  text: string
  start: number
  end: number
}

/** One recognized segment. `end` may be null for the last segment of a chunk. */
export interface SpeechSegment {
  text: string
  start: number
  end: number | null
  /** Word timestamps, when the model provides them (Whisper "_timestamped" exports). */
  words?: SpeechWord[]
}

export interface CaptionCue {
  start: Micros
  end: Micros
  text: string
  /** Word timing on the TIMELINE (µs); converted to clip-local when the caption clip is made. */
  words?: { text: string; start: Micros; end: Micros }[]
}

/** Seconds-based cue as produced from the recognizer output. */
export interface SecondsCue {
  start: number
  end: number
  text: string
  words?: SpeechWord[]
}

export interface CueOptions {
  /** Max characters on one caption (default 42, a common subtitle guideline). */
  maxChars?: number
  /** Max caption duration in seconds (default 5). */
  maxSeconds?: number
  /** Minimum caption duration in seconds (default 0.5). */
  minSeconds?: number
  /** Keep non-speech annotations like "[Music]" or "(laughs)" (default false). */
  keepAnnotations?: boolean
  /** Max words on one caption (default: no limit). "Short" captions use 1-3. */
  maxWords?: number
  /**
   * With `maxWords` and word timing: avoid captions of fewer words than this by
   * borrowing from (or joining) the caption before, inside the same phrase.
   */
  minWords?: number
}

/** Caption length presets offered when generating or re-splitting captions. */
export const CAPTION_LENGTHS: { id: string; label: string; opts: CueOptions }[] = [
  { id: 'short', label: 'Short (2-3 words)', opts: { maxWords: 3, minWords: 2, maxChars: 20 } },
  { id: 'medium', label: 'Medium (about 24 characters)', opts: { maxChars: 24 } },
  { id: 'standard', label: 'Standard (about 42 characters)', opts: { maxChars: 42 } }
]

/** Cue options for a length preset id, with an optional custom max characters (8-120). */
export function cueOptionsFor(lengthId: string, maxChars?: number | null): CueOptions {
  const base = CAPTION_LENGTHS.find((l) => l.id === lengthId)?.opts ?? CAPTION_LENGTHS[2].opts
  if (maxChars != null && Number.isFinite(maxChars)) return { ...base, maxChars: Math.round(Math.min(120, Math.max(8, maxChars))) }
  return { ...base }
}

/**
 * Where one-press captions sit and how big they are: around the bottom third
 * of a vertical video (above the caption block of short-video apps), lower on
 * wide and square ones. `y` is the caption's centre, both are canvas fractions.
 */
export function quickCaptionLayout(size: { width: number; height: number }): { y: number; fontSize: number } {
  return size.height > size.width ? { y: 0.7, fontSize: 0.036 } : { y: 0.84, fontSize: 0.06 }
}

/** Whisper writes these for silence/noise. */
const NON_SPEECH = /^\s*[[(][^\])]*[\])]\s*$/
const BLANK = /\[BLANK_AUDIO\]|\[NO_SPEECH\]|<\|[^|]*\|>/gi

export function cleanSegmentText(text: string, keepAnnotations = false): string {
  let t = text.replace(BLANK, ' ')
  if (!keepAnnotations) t = t.replace(/[[(](?:music|applause|laughter|laughs|silence|noise|inaudible|background noise|cheering|crowd)[^\])]*[\])]/gi, ' ')
  t = t.replace(/\s+/g, ' ').trim()
  if (!keepAnnotations && NON_SPEECH.test(t)) return ''
  return t
}

/**
 * Split segments into cues of at most `maxChars` characters and `maxSeconds`
 * seconds, breaking at word boundaries (preferably after punctuation). Time
 * inside a segment is shared out in proportion to the characters of each
 * piece, which tracks speech closely enough for captions.
 */
export function segmentsToCues(segments: readonly SpeechSegment[], totalSeconds: number, opts: CueOptions = {}): SecondsCue[] {
  const withText = segments.filter((s) => cleanSegmentText(s.text, opts.keepAnnotations))
  if (withText.length && withText.every((s) => s.words?.length)) return wordsToCues(withText, totalSeconds, opts)
  const maxChars = opts.maxChars ?? 42
  const maxSeconds = opts.maxSeconds ?? 5
  const minSeconds = opts.minSeconds ?? 0.5
  const out: { start: number; end: number; text: string }[] = []
  const segs = [...segments].sort((a, b) => a.start - b.start)
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const text = cleanSegmentText(s.text, opts.keepAnnotations)
    if (!text) continue
    const start = Math.max(0, s.start)
    const nextStart = segs[i + 1]?.start
    let end = s.end ?? nextStart ?? totalSeconds
    if (!(end > start)) end = Math.min(totalSeconds, start + Math.max(minSeconds, text.length / 15))
    end = Math.min(end, totalSeconds > start ? totalSeconds : end)
    const nWords = text.split(' ').filter(Boolean).length
    const minPieces = Math.max(1, Math.ceil((end - start) / maxSeconds), opts.maxWords ? Math.ceil(nWords / opts.maxWords) : 1)
    const pieces = splitText(text, maxChars, minPieces, opts.maxWords)
    const totalChars = pieces.reduce((n, p) => n + p.length, 0)
    let t = start
    for (const piece of pieces) {
      const d = ((end - start) * piece.length) / totalChars
      out.push({ start: t, end: t + d, text: piece })
      t += d
    }
  }
  // Enforce a minimum duration where there is room, never overlapping the next cue.
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (c.end - c.start < minSeconds) {
      const limit = out[i + 1]?.start ?? totalSeconds
      c.end = Math.max(c.end, Math.min(c.start + minSeconds, limit))
    }
    if (i > 0 && c.start < out[i - 1].end) c.start = out[i - 1].end
  }
  return out.filter((c) => c.end > c.start)
}

/** Words that are only punctuation / annotations are dropped; text is cleaned like segments. */
function cleanWords(words: readonly SpeechWord[], keepAnnotations?: boolean): SpeechWord[] {
  const out: SpeechWord[] = []
  for (const w of words) {
    const text = cleanSegmentText(w.text, keepAnnotations)
    if (!text) continue
    if (!/[\p{L}\p{N}]/u.test(text) && out.length) {
      // Stray punctuation token: glue it to the previous word.
      out[out.length - 1] = { ...out[out.length - 1], text: out[out.length - 1].text + text }
      continue
    }
    const start = Math.max(0, w.start)
    out.push({ text, start, end: Math.max(start, w.end) })
  }
  return out
}

/**
 * Cues from word timestamps: words are grouped into lines of at most
 * `maxChars` / `maxSeconds`, breaking early after sentence punctuation or at a
 * pause; every word keeps its recognized time.
 */
export function wordsToCues(segments: readonly SpeechSegment[], totalSeconds: number, opts: CueOptions): SecondsCue[] {
  const maxChars = opts.maxChars ?? 42
  const maxSeconds = opts.maxSeconds ?? 5
  const minSeconds = opts.minSeconds ?? 0.5
  const all = cleanWords(
    [...segments].sort((a, b) => a.start - b.start).flatMap((s) => s.words ?? []),
    opts.keepAnnotations
  ).sort((a, b) => a.start - b.start)
  const out: SecondsCue[] = []
  let cur: SpeechWord[] = []
  /** The caption being built continues the phrase of the one before (no pause or sentence end between them). */
  let continues = false
  const cueOf = (words: SpeechWord[]): SecondsCue => ({ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.text).join(' '), words })
  const flush = () => {
    if (!cur.length) return
    const prev = out[out.length - 1]?.words
    const need = (opts.minWords ?? 1) - cur.length
    // "how to serve / better" -> "how to / serve better": no lone word on screen when its phrase can spare one.
    if (continues && prev && need > 0 && prev.length - need >= (opts.minWords ?? 1)) {
      const moved = [...prev.slice(-need), ...cur]
      if (moved.map((w) => w.text).join(' ').length <= maxChars) {
        out[out.length - 1] = cueOf(prev.slice(0, -need))
        cur = moved
      }
    }
    out.push(cueOf(cur))
    cur = []
  }
  for (const w of all) {
    if (cur.length) {
      const len = cur.reduce((n, x) => n + x.text.length + 1, 0) + w.text.length
      const last = cur[cur.length - 1]
      const pause = w.start - last.end > 0.6
      const sentence = /[.!?…]$/.test(last.text) && len > maxChars * 0.4
      const full = !!opts.maxWords && cur.length >= opts.maxWords
      if (len > maxChars || w.end - cur[0].start > maxSeconds || pause || sentence || full) {
        flush()
        continues = !pause && !/[.!?…]$/.test(last.text)
      }
    }
    cur.push(w)
  }
  flush()
  // Same minimum-duration / no-overlap rules as segment cues.
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    const limit = out[i + 1]?.start ?? totalSeconds
    if (c.end - c.start < minSeconds) c.end = Math.max(c.end, Math.min(c.start + minSeconds, limit))
    c.end = Math.min(c.end, Math.max(limit, c.start))
    if (i > 0 && c.start < out[i - 1].end) c.start = out[i - 1].end
  }
  return out.filter((c) => c.end > c.start)
}

/**
 * Break `text` into pieces no longer than `maxChars` (unless a single word is
 * longer) and at least `minPieces` pieces when there are enough words.
 */
export function splitText(text: string, maxChars: number, minPieces = 1, maxWords?: number): string[] {
  const words = text.split(' ').filter(Boolean)
  if (!words.length) return []
  // Balanced pieces: as few as fit in maxChars (or minPieces), each about the same length.
  const n = Math.min(words.length, Math.max(minPieces, Math.ceil(text.length / maxChars)))
  const target = Math.min(maxChars, Math.max(12, Math.ceil((text.length / n) * 1.15)))
  const pieces: string[] = []
  let cur: string[] = []
  let len = 0
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const add = (len ? 1 : 0) + w.length
    if (len && (len + add > target || (maxWords && cur.length >= maxWords))) {
      pieces.push(cur.join(' '))
      cur = []
      len = 0
    }
    cur.push(w)
    len += (cur.length > 1 ? 1 : 0) + w.length
    // Prefer to end a piece at a sentence/clause end once it's reasonably long.
    if (/[.!?…,;:]$/.test(w) && len >= target * 0.6 && i < words.length - 1) {
      pieces.push(cur.join(' '))
      cur = []
      len = 0
    }
  }
  if (cur.length) pieces.push(cur.join(' '))
  return pieces
}

/**
 * Place cues (seconds relative to the transcribed audio, which starts at
 * `clip.sourceIn` and runs at 1x) onto the timeline: shift by the clip start,
 * map source time through the clip's speed (and speed curve, AI-001: a speed
 * ramp plays the words where the ramp puts them), and drop/clip anything
 * outside the clip.
 */
export function cuesForClip(cues: readonly SecondsCue[], clip: Pick<MediaClip, 'start' | 'duration' | 'speed' | 'reverse'> & { speedCurve?: MediaClip['speedCurve'] }): CaptionCue[] {
  const speed = clip.speed > 0 ? clip.speed : 1
  const end = clipEnd(clip)
  const c0 = { ...clip, speed }
  const span = clip.duration * speed
  // Timeline time at which source offset `off` (µs from sourceIn) plays.
  const at = (off: number): Micros => clip.start + Math.round(curvedLocalAt(c0, clip.reverse ? span - off : off))
  const map = (a: number, b: number): [Micros, Micros] =>
    clip.reverse
      ? // Reversed playback: source time runs backwards from the clip's end.
        [at(secondsToUs(b)), at(secondsToUs(a))]
      : [at(secondsToUs(a)), at(secondsToUs(b))]
  const out: CaptionCue[] = []
  for (const c of cues) {
    let [s, e] = map(c.start, c.end)
    s = Math.max(clip.start, s)
    e = Math.min(end, e)
    if (!(e > s)) continue
    const cue: CaptionCue = { start: s, end: e, text: c.text }
    if (c.words?.length) {
      let words = c.words.map((w) => {
        const [ws, we] = map(w.start, w.end)
        return { text: w.text, start: Math.max(s, Math.min(e, ws)), end: Math.max(s, Math.min(e, we)) }
      })
      if (clip.reverse) words = words.reverse()
      // Reversed clips play the words backwards; keep them in time order with the text to match.
      cue.words = words
      if (clip.reverse) cue.text = words.map((w) => w.text).join(' ')
    }
    out.push(cue)
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Languages offered in the UI (Whisper supports ~100; these are the common ones). Empty code = auto-detect. */
export const CAPTION_LANGUAGES: { code: string; label: string }[] = [
  { code: '', label: 'Detect automatically' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'vi', label: 'Vietnamese' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ar', label: 'Arabic' },
  { code: 'ru', label: 'Russian' },
  { code: 'tl', label: 'Tagalog' }
]

/**
 * Put caption cues on a NEW subtitle track ("Captions") at the top of the
 * timeline: one editable text clip per cue in the subtitle style, so they can
 * be restyled together, edited in the subtitle tools and exported as SRT.
 */
export function insertCaptionTrack(p: Project, cues: readonly CaptionCue[], name = 'Captions', style?: CaptionStylePreset | null, layout?: { y: number; fontSize: number }): { trackId: Id; clipIds: Id[] } {
  const usable = cues.filter((c) => c.text.trim())
  if (!usable.length) throw new TimelineError('No speech was found')
  const r = importSubtitleCues(p, usable, { name })
  // Word timing on every caption (recognized, or estimated when the model gave none), clip-local.
  for (const id of r.clipIds) {
    const clip = p.clips[id]
    if (clip?.type !== 'text') continue
    const end = clip.start + clip.duration
    const cue = usable.find((c) => c.start < end && c.end > clip.start && c.words?.length && c.text === clip.text.content)
    const words = cue?.words
      ? sanitizeWords(cue.words.map((w) => ({ text: w.text, start: Math.max(0, w.start - clip.start), end: Math.min(clip.duration, w.end - clip.start) })))
      : []
    clip.text.words = words.length === contentWords(clip.text.content).length ? words : estimateWords(clip.text.content, 0, clip.duration)
    if (style) applyCaptionStyle(clip.text, style)
    if (layout) {
      clip.visual.transform.y = layout.y
      clip.text.fontSize = layout.fontSize
    }
  }
  return { trackId: r.trackId, clipIds: r.clipIds }
}
