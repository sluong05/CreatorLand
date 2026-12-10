/**
 * Caption tools: find & replace across captions and text, split a caption at
 * a word, merge neighbouring captions, re-split a caption track to a new
 * caption length, and batch delete. All functions mutate a draft project
 * (run them inside `editorStore.apply`, one undo step each) and keep word
 * timing in step with the text (`setTextContent` / `retimeWords`).
 */
import { cueOptionsFor, wordsToCues, type CueOptions, type SpeechWord } from '../ai/captions'
import { cloneModel } from '../model/ids'
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import type { Micros } from '../model/time'
import type { CaptionWord, Id, Project, TextClip, TextRun } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, addClip, deleteClips, splitClip } from '../timeline/operations'
import { createTextClip } from '../model/factories'
import { contentWords, sanitizeWords, setTextContent, wordsForText } from './words'
import { projectWordRuns } from './runs'

export interface FindOptions {
  caseSensitive?: boolean
  wholeWord?: boolean
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The search pattern, or null for an empty query. Whole words use letter/digit boundaries (works for accents). */
export function findPattern(find: string, opts: FindOptions = {}): RegExp | null {
  if (!find) return null
  const body = escapeRegExp(find)
  const src = opts.wholeWord ? `(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])` : body
  return new RegExp(src, `gu${opts.caseSensitive ? '' : 'i'}`)
}

/** Text clips searched: on the given tracks, or every text clip when `trackIds` is null. Time order. */
export function searchableTextClips(p: Project, trackIds: readonly Id[] | null): TextClip[] {
  const set = trackIds ? new Set(trackIds) : null
  return Object.values(p.clips)
    .filter((c): c is TextClip => c.type === 'text' && (!set || set.has(c.trackId)))
    .sort((a, b) => a.start - b.start || a.trackId.localeCompare(b.trackId))
}

export interface TextMatch {
  clipId: Id
  /** Matches in this clip. */
  count: number
}

/** Clips containing `find`, in time order, with the number of matches in each. */
export function findInText(p: Project, trackIds: readonly Id[] | null, find: string, opts: FindOptions = {}): TextMatch[] {
  const re = findPattern(find, opts)
  if (!re) return []
  const out: TextMatch[] = []
  for (const c of searchableTextClips(p, trackIds)) {
    const n = c.text.content.match(re)?.length ?? 0
    if (n) out.push({ clipId: c.id, count: n })
  }
  return out
}

/**
 * Replace every match in the searched clips (locked tracks are skipped).
 * Word timing follows the text: unchanged words keep their times. Returns the
 * number of replacements; throws when there is nothing to replace.
 */
export function replaceInText(p: Project, trackIds: readonly Id[] | null, find: string, replace: string, opts: FindOptions = {}): number {
  const re = findPattern(find, opts)
  if (!re) throw new TimelineError('Type the text to find')
  let n = 0
  for (const c of searchableTextClips(p, trackIds)) {
    if (getTrack(p, c.trackId)?.locked) continue
    const count = c.text.content.match(re)?.length ?? 0
    if (!count) continue
    const next = c.text.content.replace(re, () => replace)
    setTextContent(c, next)
    if (c.name === '' || c.name.startsWith('Subtitle') || c.text.content.startsWith(c.name.slice(0, 10))) c.name = next.slice(0, 40) || c.name
    n += count
  }
  if (!n) throw new TimelineError(`"${find}" was not found`)
  return n
}

/** Word index for a caret position in caption text: the first word at or after the caret (a word cut in half goes right). */
export function wordIndexAtCaret(content: string, caret: number): number {
  const before = content.slice(0, Math.max(0, caret))
  let n = contentWords(before).length
  if (n > 0 && /\S$/.test(before) && /^\S/.test(content.slice(caret))) n -= 1
  return n
}

/**
 * Split a caption so word `wordIndex` starts the second caption. The cut is at
 * that word's start (word timing, or estimated from the text). Each half gets
 * its own text and words. Returns [leftId, rightId].
 */
export function splitCaptionAtWord(p: Project, clipId: Id, wordIndex: number): [Id, Id] {
  const c = p.clips[clipId]
  if (!c || c.type !== 'text') throw new TimelineError('Select a caption to split')
  const words = wordsForText(c.text, c.duration)
  if (wordIndex <= 0 || wordIndex >= words.length) throw new TimelineError('Put the cursor between two words to split the caption there')
  // Cut between the previous word's end and this word's start (at the start when they touch).
  let at = words[wordIndex].start
  if (at - words[wordIndex - 1].end > 0) at = Math.round((at + words[wordIndex - 1].end) / 2)
  at = Math.min(c.duration - MIN_CLIP_DURATION, Math.max(MIN_CLIP_DURATION, at))
  // Make sure the cut falls between the two words for the word split (midpoint rule in splitCaptionWords).
  const fixed: CaptionWord[] = words.map((w, i) => (i < wordIndex ? { ...w, end: Math.min(w.end, at) } : { ...w, start: Math.max(w.start, at), end: Math.max(w.end, Math.max(w.start, at)) }))
  c.text.words = fixed
  const r = splitClip(p, c.id, c.start + at)
  if (!r) throw new TimelineError('This caption is too short to split')
  const left = p.clips[r[0]] as TextClip
  const right = p.clips[r[1]] as TextClip
  // Exact text halves (splitCaptionWords keeps words; make sure the content matches even with line breaks).
  const all = contentWords(c.text.content)
  if (contentWords(left.text.content).length !== wordIndex) {
    const src = right.text.content
    const runs = right.text.runs
    left.text.content = all.slice(0, wordIndex).join(' ')
    right.text.content = all.slice(wordIndex).join(' ')
    if (runs?.length) {
      const l = projectWordRuns(src, runs, 0, wordIndex, left.text.content)
      const r = projectWordRuns(src, runs, wordIndex, all.length - wordIndex, right.text.content)
      if (l.length) left.text.runs = l
      else delete left.text.runs
      if (r.length) right.text.runs = r
      else delete right.text.runs
    }
  }
  left.name = left.text.content.slice(0, 40) || left.name
  right.name = right.text.content.slice(0, 40) || right.name
  return [left.id, right.id]
}

/**
 * Merge captions on one track into the first: text joined with a space, word
 * timings kept (re-based), the caption stretched to the end of the last one.
 * Captions must follow each other on the track (no other clip between).
 */
export function mergeCaptions(p: Project, ids: readonly Id[]): Id {
  const clips = [...new Set(ids)].map((id) => p.clips[id]).filter((c): c is TextClip => c?.type === 'text').sort((a, b) => a.start - b.start)
  if (clips.length < 2) throw new TimelineError('Select two or more captions next to each other to merge')
  const track = clips[0].trackId
  if (clips.some((c) => c.trackId !== track)) throw new TimelineError('Captions on different tracks can\'t be merged')
  if (getTrack(p, track)?.locked) throw new TimelineError('Track is locked')
  const onTrack = clipsOnTrack(p, track)
  const i0 = onTrack.findIndex((c) => c.id === clips[0].id)
  if (clips.some((c, k) => onTrack[i0 + k]?.id !== c.id)) throw new TimelineError('Only captions next to each other can be merged')
  const first = clips[0]
  const words: CaptionWord[] = []
  const texts: string[] = []
  const sources = clips.map((c) => ({ content: c.text.content, runs: c.text.runs, words: contentWords(c.text.content).length }))
  for (const c of clips) {
    const off = c.start - first.start
    for (const w of wordsForText(c.text, c.duration)) words.push({ text: w.text, start: w.start + off, end: w.end + off })
    texts.push(c.text.content.trim())
  }
  const end = clipEnd(clips[clips.length - 1])
  deleteClips(p, clips.slice(1).map((c) => c.id))
  first.duration = end - first.start
  // Keyframes past the old end just hold their last value; drop out-animation timing issues by keeping the last caption's.
  first.visual.animationOut = clips[clips.length - 1].visual.animationOut
  first.text.content = texts.filter(Boolean).join(' ')
  // Style runs of every merged caption, word by word.
  const runs: TextRun[] = []
  let w0 = 0
  for (const s of sources) {
    runs.push(...projectWordRuns(s.content, s.runs, 0, s.words, first.text.content, w0))
    w0 += s.words
  }
  if (runs.length) first.text.runs = runs
  else delete first.text.runs
  first.text.words = sanitizeWords(words)
  if (contentWords(first.text.content).length !== first.text.words.length) delete first.text.words
  first.name = first.text.content.slice(0, 40) || first.name
  return first.id
}

/**
 * Rebuild a caption track's captions from their word timing with new length
 * options (e.g. "Short" = at most 3 words). Every word keeps its time; the
 * style of the first caption is used for all. Returns the new clip ids.
 */
export function resplitCaptionTrack(p: Project, trackId: Id, opts: CueOptions): Id[] {
  const track = getTrack(p, trackId)
  if (!track || track.kind !== 'text') throw new TimelineError('Pick a caption track')
  if (track.locked) throw new TimelineError('Track is locked')
  const clips = clipsOnTrack(p, trackId).filter((c): c is TextClip => c.type === 'text')
  if (!clips.length) throw new TimelineError('This track has no captions')
  const words: SpeechWord[] = []
  for (const c of clips) {
    if (!c.enabled) continue
    for (const w of wordsForText(c.text, c.duration)) words.push({ text: w.text, start: (c.start + w.start) / 1e6, end: (c.start + w.end) / 1e6 })
  }
  if (!words.length) throw new TimelineError('This track has no words to re-split')
  const style = clips[0]
  const total = clipEnd(clips[clips.length - 1]) / 1e6
  // Captions keep their exact range: don't let the minimum duration push past the last word.
  const cues = wordsToCues([{ text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, words }], total, { ...opts, keepAnnotations: true })
  deleteClips(p, clips.map((c) => c.id))
  const ids: Id[] = []
  for (const cue of cues) {
    const start: Micros = Math.round(cue.start * 1e6)
    const dur: Micros = Math.round(cue.end * 1e6) - start
    if (dur < MIN_CLIP_DURATION) continue
    const text = { ...cloneModel(style.text), content: cue.text }
    text.words = sanitizeWords((cue.words ?? []).map((w) => ({ text: w.text, start: Math.max(0, Math.round(w.start * 1e6) - start), end: Math.min(dur, Math.round(w.end * 1e6) - start) })))
    if (text.words.length !== contentWords(cue.text).length) delete text.words
    const clip = createTextClip({ trackId, start }, text, dur)
    clip.visual = cloneModel(style.visual)
    clip.name = cue.text.slice(0, 40) || 'Caption'
    ids.push(addClip(p, clip).id)
  }
  return ids
}

/** Re-split with a length preset id (see CAPTION_LENGTHS) and optional max characters. */
export function resplitCaptionTrackPreset(p: Project, trackId: Id, lengthId: string, maxChars?: number | null): Id[] {
  return resplitCaptionTrack(p, trackId, cueOptionsFor(lengthId, maxChars))
}

/** Ids of the text clips on a track, in time order (select all captions). */
export function captionIdsOnTrack(p: Project, trackId: Id): Id[] {
  return clipsOnTrack(p, trackId)
    .filter((c) => c.type === 'text')
    .map((c) => c.id)
}
