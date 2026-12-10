/**
 * Transcript editing (edit the video by editing its text) and filler-word
 * removal.
 *
 * The transcript of a clip is the word timing of its captions: every caption
 * (text clip on a subtitle track) over the clip carries `text.words`
 * (clip-local µs, from Whisper word timestamps, or estimated). Those captions
 * were placed through the clip's speed and reverse (`cuesForClip`), so a
 * word's TIMELINE span is exactly where the clip plays it. Deleting words is a
 * ripple cut of those spans (`rippleRemoveSpans`) on the clip's tracks plus the
 * caption tracks, which also drops the words from the captions.
 */
import { clipEnd } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, Project, TextClip } from '../model/types'
import { wordsForText } from '../text/words'
import { normalizeSpans, type Span } from '../timeline/rippleCut'

export interface TranscriptWord {
  /** Stable key: caption id + word index. */
  key: string
  captionId: Id
  index: number
  text: string
  /** Timeline µs. */
  start: Micros
  end: Micros
}

/** Captions (text clips on subtitle tracks) in time order, optionally only those over [from, to). */
export function captionClips(p: Project, from = 0, to = Number.MAX_SAFE_INTEGER): TextClip[] {
  const subs = new Set(p.tracks.filter((t) => t.kind === 'text' && t.subtitles).map((t) => t.id))
  return Object.values(p.clips)
    .filter((c): c is TextClip => c.type === 'text' && subs.has(c.trackId) && c.start < to && clipEnd(c) > from)
    .sort((a, b) => a.start - b.start || a.trackId.localeCompare(b.trackId))
}

/**
 * Words said over [from, to) of the timeline (a clip's span), in time order.
 * A word belongs to the range when its middle is inside.
 */
export function transcriptWords(p: Project, from = 0, to = Number.MAX_SAFE_INTEGER): TranscriptWord[] {
  const out: TranscriptWord[] = []
  for (const c of captionClips(p, from, to)) {
    wordsForText(c.text, c.duration).forEach((w, i) => {
      const start = c.start + w.start
      const end = c.start + w.end
      const mid = (start + end) / 2
      if (mid >= from && mid < to) out.push({ key: `${c.id}:${i}`, captionId: c.id, index: i, text: w.text, start, end })
    })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/**
 * Timeline spans to cut for the chosen words: runs of consecutive chosen
 * words become one span from the first word's start to the last word's end
 * (the pauses between them go too).
 */
export function spansForWords(words: readonly TranscriptWord[], chosen: ReadonlySet<string>): Span[] {
  const spans: Span[] = []
  let run: Span | null = null
  for (const w of words) {
    if (chosen.has(w.key)) {
      if (run) run[1] = Math.max(run[1], w.end)
      else run = [w.start, w.end]
    } else if (run) {
      spans.push(run)
      run = null
    }
  }
  if (run) spans.push(run)
  return normalizeSpans(spans)
}

/** Word normalized for matching: lower case, letters/digits/apostrophes only. */
export function normWord(w: string): string {
  return w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
}

/** Hesitation sounds that are always fillers. */
export const FILLER_WORDS: ReadonlySet<string> = new Set(['um', 'umm', 'ummm', 'uh', 'uhh', 'uhhh', 'uhm', 'er', 'err', 'erm', 'ah', 'ahh', 'hmm', 'hm', 'hmmm', 'mm', 'mmm', 'eh', 'em'])

/** Verbal tics that are fillers only sometimes; marked when `soft` is on. */
export const SOFT_FILLERS: readonly string[][] = [['like'], ['you', 'know'], ['i', 'mean'], ['basically'], ['literally'], ['actually'], ['sort', 'of'], ['kind', 'of']]

export type FillerKind = 'filler' | 'repeat'

export interface FillerMatch {
  key: string
  kind: FillerKind
}

/**
 * Fillers in a transcript: hesitation sounds ("um", "uh", "erm"…), optional
 * verbal tics ("like", "you know"…), and immediate repeats ("I I", "the the",
 * "I was I was"): the first copy is marked, the last one kept.
 */
export function findFillers(words: readonly Pick<TranscriptWord, 'key' | 'text'>[], opts: { soft?: boolean } = {}): FillerMatch[] {
  const n = words.map((w) => normWord(w.text))
  const out = new Map<string, FillerKind>()
  for (let i = 0; i < n.length; i++) {
    if (!n[i]) continue
    if (FILLER_WORDS.has(n[i])) {
      out.set(words[i].key, 'filler')
      continue
    }
    if (opts.soft) {
      for (const phrase of SOFT_FILLERS) {
        if (phrase.every((p, k) => n[i + k] === p)) {
          for (let k = 0; k < phrase.length; k++) out.set(words[i + k].key, 'filler')
          break
        }
      }
    }
  }
  // Repeats: a run of 1-3 words said twice in a row (skipping fillers in between is not attempted).
  for (let len = 3; len >= 1; len--) {
    for (let i = 0; i + 2 * len <= n.length; i++) {
      let same = true
      for (let k = 0; k < len; k++) if (!n[i + k] || n[i + k] !== n[i + len + k]) same = false
      if (!same) continue
      // Single short words like "no no" or "very very" may be deliberate only when emphatic; still a repeat.
      const keys = words.slice(i, i + len).map((w) => w.key)
      if (keys.some((k) => out.has(k))) continue
      for (const k of keys) out.set(k, 'repeat')
    }
  }
  return words.filter((w) => out.has(w.key)).map((w) => ({ key: w.key, kind: out.get(w.key)! }))
}
