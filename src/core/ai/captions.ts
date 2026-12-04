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
import { secondsToUs, type Micros } from '../model/time'
import type { Id, MediaClip, Project } from '../model/types'
import { TimelineError } from '../timeline/operations'
import { importSubtitleCues } from '../text/subtitles'

/** One recognized segment. `end` may be null for the last segment of a chunk. */
export interface SpeechSegment {
  text: string
  start: number
  end: number | null
}

export interface CaptionCue {
  start: Micros
  end: Micros
  text: string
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
export function segmentsToCues(segments: readonly SpeechSegment[], totalSeconds: number, opts: CueOptions = {}): { start: number; end: number; text: string }[] {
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
    const pieces = splitText(text, maxChars, Math.max(1, Math.ceil((end - start) / maxSeconds)))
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

/**
 * Break `text` into pieces no longer than `maxChars` (unless a single word is
 * longer) and at least `minPieces` pieces when there are enough words.
 */
export function splitText(text: string, maxChars: number, minPieces = 1): string[] {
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
    if (len && len + add > target) {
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
 * divide by the clip's speed, and drop/clip anything outside the clip.
 */
export function cuesForClip(cues: readonly { start: number; end: number; text: string }[], clip: Pick<MediaClip, 'start' | 'duration' | 'speed' | 'reverse'>): CaptionCue[] {
  const speed = clip.speed > 0 ? clip.speed : 1
  const end = clipEnd(clip)
  const out: CaptionCue[] = []
  for (const c of cues) {
    let s: Micros
    let e: Micros
    if (clip.reverse) {
      // Reversed playback: source time runs backwards from the clip's end.
      s = end - Math.round(secondsToUs(c.end) / speed)
      e = end - Math.round(secondsToUs(c.start) / speed)
    } else {
      s = clip.start + Math.round(secondsToUs(c.start) / speed)
      e = clip.start + Math.round(secondsToUs(c.end) / speed)
    }
    s = Math.max(clip.start, s)
    e = Math.min(end, e)
    if (e > s) out.push({ start: s, end: e, text: c.text })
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
export function insertCaptionTrack(p: Project, cues: readonly CaptionCue[], name = 'Captions'): { trackId: Id; clipIds: Id[] } {
  const usable = cues.filter((c) => c.text.trim())
  if (!usable.length) throw new TimelineError('No speech was found')
  const r = importSubtitleCues(p, usable, { name })
  return { trackId: r.trackId, clipIds: r.clipIds }
}
