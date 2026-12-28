/**
 * Word-by-word captions: per-word timing on a text clip and the animated
 * caption styles that highlight the word being spoken (CapCut-style).
 *
 * A text clip may carry `text.words`: one entry per whitespace-separated word
 * of `text.content`, in order, with CLIP-LOCAL times (µs from the clip start),
 * so moving the clip keeps the words in sync. Editing the text re-aligns the
 * timings (`retimeWords`): unchanged words keep their times, edited words take
 * the time of the words they replace, inserted words share a neighbour's time.
 *
 * Everything here is pure; the resolver turns the clip-local time into a
 * `WordAnimState` per layer and the canvas text drawer asks `wordLook` how to
 * draw each word, so preview and export (which share both) match exactly.
 */
import type { Micros } from '../model/time'
import { clipsOnTrack } from '../model/queries'
import { projectWordRuns, remapRuns } from './runs'
import type { CaptionWord, Id, Project, TextClip, TextProps, TextRun, WordAnimation, WordStyle } from '../model/types'

/** Words of a caption, as the timing list indexes them (whitespace-separated, newlines included). */
export function contentWords(content: string): string[] {
  return content.split(/\s+/).filter(Boolean)
}

/** Shortest time a word keeps when timings are squeezed. */
export const MIN_WORD_US: Micros = 40_000

/** Spread the words of `content` over [start, end) in proportion to their length (+1 for the gap). */
export function estimateWords(content: string, start: Micros, end: Micros): CaptionWord[] {
  const words = contentWords(content)
  if (!words.length || end <= start) return []
  const weights = words.map((w) => [...w].length + 1)
  const total = weights.reduce((a, b) => a + b, 0)
  const out: CaptionWord[] = []
  let acc = 0
  for (let i = 0; i < words.length; i++) {
    const s = start + Math.round(((end - start) * acc) / total)
    acc += weights[i]
    const e = i === words.length - 1 ? end : start + Math.round(((end - start) * acc) / total)
    out.push({ text: words[i], start: s, end: e })
  }
  return out
}

/** Sorted, non-overlapping, each at least a hair long; text is whitespace-free. */
export function sanitizeWords(words: readonly CaptionWord[]): CaptionWord[] {
  const out: CaptionWord[] = []
  for (const w of words) {
    const text = w.text.trim()
    if (!text || !Number.isFinite(w.start) || !Number.isFinite(w.end)) continue
    // A word with spaces inside (tokenizer quirk) becomes several, sharing its time.
    const parts = contentWords(text)
    const s = Math.round(w.start)
    const e = Math.max(s, Math.round(w.end))
    const step = (e - s) / parts.length
    parts.forEach((t, i) => out.push({ text: t, start: Math.round(s + step * i), end: Math.round(s + step * (i + 1)), ...(w.emphasis ? { emphasis: true } : {}) }))
  }
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].start) out[i].start = out[i - 1].start
    if (out[i - 1].end > out[i].start) out[i - 1].end = out[i].start
  }
  for (const w of out) if (w.end < w.start) w.end = w.start
  return out
}

/** Normalize for matching edited text against old words (case and punctuation don't matter). */
function norm(w: string): string {
  return w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
}

/**
 * New timings for `content` given the old words: a word-level diff (LCS) keeps
 * the times of unchanged words; a run of replaced words shares the span of the
 * old words it replaces; pure insertions split the time of the word before
 * (or after) them. `fallback` is the clip span used when there were no words.
 */
export function retimeWords(old: readonly CaptionWord[], content: string, fallback: { start: Micros; end: Micros }): CaptionWord[] {
  const next = contentWords(content)
  if (!next.length) return []
  if (!old.length) return estimateWords(content, fallback.start, fallback.end)
  const a = old.map((w) => norm(w.text))
  const b = next.map(norm)
  // LCS table (captions are short, so O(n·m) is fine).
  const n = a.length
  const m = b.length
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  // Walk the table: anchors are matched pairs; gaps between anchors are replaced runs.
  const anchors: [number, number][] = []
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) {
      anchors.push([i, j])
      i++
      j++
    } else if (L[i + 1][j] >= L[i][j + 1]) i++
    else j++
  }
  const out: (CaptionWord | null)[] = next.map(() => null)
  for (const [i, j] of anchors) out[j] = { text: next[j], start: old[i].start, end: old[i].end, ...(old[i].emphasis ? { emphasis: true } : {}) }
  // Fill each gap between anchors (and before the first / after the last).
  const bounds: [number, number][] = [[-1, -1], ...anchors, [n, m]]
  for (let k = 0; k < bounds.length - 1; k++) {
    const [i0, j0] = bounds[k]
    const [i1, j1] = bounds[k + 1]
    const newCount = j1 - j0 - 1
    if (newCount <= 0) continue
    const oldCount = i1 - i0 - 1
    let s: Micros
    let e: Micros
    if (oldCount > 0) {
      s = old[i0 + 1].start
      e = old[i1 - 1].end
    } else {
      // Pure insertion: take the second half of the word before, else the first half of the word after.
      const before = j0 >= 0 ? out[j0] : null
      const after = j1 < m ? out[j1] : null
      if (before && before.end - before.start >= 2 * MIN_WORD_US) {
        const mid = Math.round((before.start + before.end) / 2)
        s = mid
        e = before.end
        before.end = mid
      } else if (after && after.end - after.start >= 2 * MIN_WORD_US) {
        const mid = Math.round((after.start + after.end) / 2)
        s = after.start
        e = mid
        after.start = mid
      } else {
        s = before?.end ?? after?.start ?? fallback.start
        e = Math.max(s, after?.start ?? s)
      }
    }
    const span = estimateWords(next.slice(j0 + 1, j1).join(' '), s, Math.max(s + 1, e))
    span.forEach((w, q) => (out[j0 + 1 + q] = w))
  }
  return sanitizeWords(out.filter((w): w is CaptionWord => !!w))
}

/**
 * Change a text clip's content, keeping word timing in step (re-aligned with
 * `retimeWords`). Clips without timing just get the new text.
 */
export function setTextContent(clip: TextClip, content: string): void {
  const old = clip.text.words
  const before = clip.text.content
  clip.text.content = content
  if (clip.text.runs?.length) {
    // Style runs follow the edit (core/text/runs.ts).
    const runs = remapRuns(clip.text.runs, before, content)
    if (runs.length) clip.text.runs = runs
    else delete clip.text.runs
  }
  if (old?.length || hasWordAnimation(clip.text)) {
    const words = retimeWords(old ?? [], content, { start: 0, end: clip.duration })
    if (words.length) clip.text.words = words
    else delete clip.text.words
  }
}

/** Words aligned with the clip's current content (re-estimated when they don't line up). */
export function wordsForText(t: TextProps, clipDuration: Micros): CaptionWord[] {
  const words = contentWords(t.content)
  if (t.words && t.words.length === words.length) return t.words
  if (t.words?.length) return retimeWords(t.words, t.content, { start: 0, end: clipDuration })
  return estimateWords(t.content, 0, clipDuration)
}

/** Shift word times by `-delta` (the clip's start moved later by `delta` while the words stay put on the timeline). */
export function shiftWords(t: TextProps, delta: Micros): void {
  if (!t.words?.length || delta === 0) return
  t.words = t.words.map((w) => ({ ...w, start: w.start - delta, end: w.end - delta }))
}

/**
 * Splitting a caption at clip-local `offset`: words that start before it stay
 * on the left (with their text), the rest go to the right half, re-based to its
 * start. Plain text (no word timing) is left alone (both halves keep it).
 */
export function splitCaptionWords(left: TextClip, right: TextClip, offset: Micros): void {
  const words = left.text.words
  if (!words?.length || words.length !== contentWords(left.text.content).length) return
  const cut = words.findIndex((w) => (w.start + w.end) / 2 >= offset)
  if (cut <= 0 || cut >= words.length) return
  const l = words.slice(0, cut)
  const r = words.slice(cut).map((w) => ({ ...w, start: w.start - offset, end: w.end - offset }))
  const old = left.text.content
  const runs = left.text.runs
  left.text.words = l.map((w) => ({ ...w, end: Math.min(w.end, offset) }))
  left.text.content = l.map((w) => w.text).join(' ')
  right.text.words = r.map((w) => ({ ...w, start: Math.max(0, w.start) }))
  right.text.content = r.map((w) => w.text).join(' ')
  if (runs?.length) {
    setRuns(left.text, projectWordRuns(old, runs, 0, l.length, left.text.content))
    setRuns(right.text, projectWordRuns(old, runs, l.length, r.length, right.text.content))
  }
}

function setRuns(t: TextProps, runs: TextRun[]): void {
  if (runs.length) t.runs = runs
  else delete t.runs
}

/** Set one word's start (its predecessor's end follows); times are clamped between neighbours. */
export function setWordStart(words: CaptionWord[], i: number, start: Micros): void {
  const w = words[i]
  if (!w) return
  const lo = i > 0 ? words[i - 1].start + MIN_WORD_US : 0
  const hi = w.end - MIN_WORD_US
  const s = Math.round(Math.max(lo, Math.min(hi, start)))
  const prev = i > 0 ? words[i - 1] : null
  // Words that touched keep touching (the boundary moves); a pause stays a pause unless overrun.
  const touching = !!prev && prev.end >= w.start - 1
  w.start = s
  if (prev && (touching || prev.end > s)) prev.end = s
}

/** Set one word's end (the next word's start is pushed if needed). */
export function setWordEnd(words: CaptionWord[], i: number, end: Micros, clipDuration: Micros): void {
  const w = words[i]
  if (!w) return
  const lo = w.start + MIN_WORD_US
  const hi = i < words.length - 1 ? words[i + 1].end - MIN_WORD_US : clipDuration
  const e = Math.round(Math.max(lo, Math.min(hi, end)))
  const next = i < words.length - 1 ? words[i + 1] : null
  const touching = !!next && next.start <= w.end + 1
  w.end = e
  if (next && (touching || next.start < e)) next.start = e
}

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

/** How long the pop / bounce / fade-in of a word lasts. */
export const WORD_ANIM_SECONDS = 0.18

export const WORD_ANIMATIONS: { id: WordAnimation; label: string; hint: string }[] = [
  { id: 'none', label: 'None', hint: 'Plain text, no word timing' },
  { id: 'highlight', label: 'Highlight', hint: 'The spoken word changes colour' },
  { id: 'pop', label: 'Pop', hint: 'The spoken word pops bigger in colour' },
  { id: 'box', label: 'Box', hint: 'A coloured box sits behind the spoken word' },
  { id: 'karaoke', label: 'Karaoke', hint: 'Words fill with colour as they are said' },
  { id: 'reveal', label: 'Word by word', hint: 'Words appear one by one as they are said' },
  { id: 'bounce', label: 'Bounce', hint: 'The spoken word jumps up' },
  { id: 'single', label: 'One word', hint: 'Only the spoken word is shown' }
]

export function defaultWordStyle(animation: WordAnimation = 'highlight'): WordStyle {
  return { animation, color: '#FFD43B', boxColor: '#7C3AED', scale: 1.2 }
}

export function hasWordAnimation(t: TextProps | undefined): boolean {
  return !!t?.wordStyle && t.wordStyle.animation !== 'none'
}

/**
 * Animation state of a caption at clip-local time `local`: which word is being
 * spoken (the last one that has started; -1 before the first), how far into
 * its pop-in (seconds, capped so frames after the pop are identical), and the
 * fraction of the word said so far (karaoke only, otherwise 0). Kept small and
 * quantized so the exporter can tell identical frames apart by value.
 */
export interface WordAnimState {
  index: number
  since: number
  frac: number
}

export function wordAnimState(t: TextProps, local: Micros, clipDuration: Micros): WordAnimState | undefined {
  if (!hasWordAnimation(t)) return undefined
  const words = wordsForText(t, clipDuration)
  let index = -1
  for (let i = 0; i < words.length; i++) {
    if (words[i].start <= local) index = i
    else break
  }
  if (index < 0) return { index, since: 0, frac: 0 }
  const w = words[index]
  const anim = t.wordStyle!.animation
  // Only animations that move use `since`; the rest keep it 0 so their frames stay identical.
  const moves = anim === 'pop' || anim === 'box' || anim === 'reveal' || anim === 'bounce' || anim === 'single'
  const since = moves ? Math.min(WORD_ANIM_SECONDS, Math.round((local - w.start) / 1000) / 1000) : 0
  const frac = anim === 'karaoke' && w.end > w.start ? Math.min(1, Math.round(((local - w.start) / (w.end - w.start)) * 100) / 100) : 0
  return { index, since, frac }
}

/** How to draw word `i` given the caption's animation state. */
export interface WordLook {
  visible: boolean
  /** Fill colour override (null = the text colour). */
  color: string | null
  /** 0..1 of the word's width drawn in `color` from the left (karaoke); 1 = whole word. */
  colorFrac: number
  scale: number
  /** Vertical offset as a fraction of the font size (negative = up). */
  dy: number
  alpha: number
  /** Draw a box in this colour behind the word. */
  box: string | null
}

const PLAIN: WordLook = { visible: true, color: null, colorFrac: 1, scale: 1, dy: 0, alpha: 1, box: null }

function easeOutBack(x: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}

export function wordLook(style: WordStyle, i: number, s: WordAnimState): WordLook {
  const active = i === s.index
  const past = i < s.index
  const k = Math.max(0, Math.min(1, s.since / WORD_ANIM_SECONDS))
  switch (style.animation) {
    case 'highlight':
      return active ? { ...PLAIN, color: style.color } : PLAIN
    case 'pop':
      return active ? { ...PLAIN, color: style.color, scale: 1 + (style.scale - 1) * Math.min(1.15, easeOutBack(k)) } : PLAIN
    case 'box':
      return active ? { ...PLAIN, box: style.boxColor, scale: 1 + (style.scale - 1) * 0.4 * easeOutBack(k) } : PLAIN
    case 'karaoke':
      return past ? { ...PLAIN, color: style.color } : active ? { ...PLAIN, color: style.color, colorFrac: s.frac } : PLAIN
    case 'reveal':
      if (past) return PLAIN
      if (!active) return { ...PLAIN, visible: false }
      return { ...PLAIN, color: style.color, alpha: k, scale: 0.6 + 0.4 * easeOutBack(k) }
    case 'bounce':
      return active ? { ...PLAIN, color: style.color, dy: -0.18 * Math.sin(Math.PI * Math.min(1, k)) } : PLAIN
    case 'single':
      return active ? { ...PLAIN, scale: 0.7 + 0.3 * easeOutBack(k) } : { ...PLAIN, visible: false }
    default:
      return PLAIN
  }
}

// ---------------------------------------------------------------------------
// Preset caption styles (text look + word animation)
// ---------------------------------------------------------------------------

export interface CaptionStylePreset {
  id: string
  label: string
  text: Partial<TextProps>
  wordStyle: WordStyle
}

const outline = (color: string, width: number) => ({ enabled: true, color, width })
const noBox = { enabled: false, color: '#000000', opacity: 0.6, padding: 0.25, radius: 0.15 }
const softShadow = { enabled: true, color: '#000000', opacity: 0.6, blur: 0.012, offsetX: 0, offsetY: 0.004 }

/** The look one-press captions (the `quickCaptions` command) use. */
export const QUICK_CAPTION_STYLE = 'classic'

export const CAPTION_STYLE_PRESETS: CaptionStylePreset[] = [
  {
    id: 'bold-yellow',
    label: 'Bold highlight',
    text: { fontWeight: 800, color: '#FFFFFF', uppercase: true, stroke: outline('#000000', 0.12), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'highlight', color: '#FFD43B', boxColor: '#7C3AED', scale: 1.25 }
  },
  {
    id: 'pop-green',
    label: 'Pop',
    text: { fontWeight: 900, color: '#FFFFFF', uppercase: true, stroke: outline('#000000', 0.14), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'pop', color: '#4ADE80', boxColor: '#7C3AED', scale: 1.2 }
  },
  {
    id: 'box-purple',
    label: 'Boxed word',
    text: { fontWeight: 800, color: '#FFFFFF', uppercase: true, stroke: outline('#000000', 0.06), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'box', color: '#FFFFFF', boxColor: '#D946EF', scale: 1.15 }
  },
  {
    id: 'karaoke',
    label: 'Karaoke',
    text: { fontWeight: 700, color: '#FFFFFF', uppercase: false, stroke: outline('#000000', 0.1), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'karaoke', color: '#38BDF8', boxColor: '#7C3AED', scale: 1.2 }
  },
  {
    id: 'word-by-word',
    label: 'Word by word',
    text: { fontWeight: 800, color: '#FFFFFF', uppercase: false, stroke: outline('#000000', 0.1), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'reveal', color: '#FFFFFF', boxColor: '#7C3AED', scale: 1.2 }
  },
  {
    id: 'bounce',
    label: 'Bounce',
    text: { fontWeight: 800, color: '#FFFFFF', uppercase: true, stroke: outline('#000000', 0.12), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'bounce', color: '#FF6A5B', boxColor: '#7C3AED', scale: 1.2 }
  },
  {
    id: 'one-word',
    label: 'One word',
    text: { fontWeight: 900, color: '#FFFFFF', uppercase: true, fontSize: 0.08, stroke: outline('#000000', 0.12), background: noBox, shadow: softShadow },
    wordStyle: { animation: 'single', color: '#FFFFFF', boxColor: '#7C3AED', scale: 1.2 }
  },
  {
    // Creator ("UGC") captions: plain white, black outline, no box and no word animation.
    id: 'classic',
    label: 'Classic',
    text: { fontFamily: 'Montserrat', fontWeight: 700, color: '#FFFFFF', uppercase: false, stroke: outline('#000000', 0.12), background: noBox, shadow: { ...softShadow, enabled: false } },
    wordStyle: { animation: 'none', color: '#FFFFFF', boxColor: '#7C3AED', scale: 1 }
  }
]

/** Apply a preset's look and word animation to a caption (content and timing stay; the font too unless the preset names one). */
export function applyCaptionStyle(t: TextProps, preset: CaptionStylePreset): void {
  Object.assign(t, structuredClone(preset.text))
  t.wordStyle = { ...preset.wordStyle }
}

/**
 * Give every text clip on `trackId` the same caption look: a preset (look +
 * animation) or just a word style. Content and word timing stay per clip.
 * Returns how many clips changed.
 */
export function applyCaptionStyleToTrack(p: Project, trackId: Id, style: { preset: CaptionStylePreset } | { wordStyle: WordStyle }): number {
  let n = 0
  for (const c of clipsOnTrack(p, trackId)) {
    if (c.type !== 'text') continue
    if ('preset' in style) applyCaptionStyle(c.text, style.preset)
    else c.text.wordStyle = { ...style.wordStyle }
    if (hasWordAnimation(c.text) && !c.text.words?.length) c.text.words = estimateWords(c.text.content, 0, c.duration)
    n++
  }
  return n
}
