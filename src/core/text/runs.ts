/**
 * Style runs (per-word / per-character styling of one text clip).
 *
 * `TextProps.runs` holds half-open ranges of `content` (UTF-16 offsets) with
 * style overrides (colour, font, weight, italic, underline, size scale). The
 * layout measures and the canvas drawer paints each run with its own style, so
 * preview and export match. When the content is edited, `remapRuns` moves the
 * runs with the text: a run grows when text is typed inside it, shrinks when
 * part of it is deleted, and shifts when text before it changes.
 *
 * Pure and DOM-free.
 */
import type { TextProps, TextRun, TextRunStyle } from '../model/types'

export const RUN_STYLE_KEYS = ['color', 'fontFamily', 'fontWeight', 'italic', 'underline', 'scale'] as const
export type RunStyleKey = (typeof RUN_STYLE_KEYS)[number]

export const MIN_RUN_SCALE = 0.25
export const MAX_RUN_SCALE = 4

/** Only the valid style keys of `s` (drops undefined, clamps the scale). */
export function cleanRunStyle(s: TextRunStyle): TextRunStyle {
  const out: TextRunStyle = {}
  if (typeof s.color === 'string' && s.color) out.color = s.color
  if (typeof s.fontFamily === 'string' && s.fontFamily) out.fontFamily = s.fontFamily
  if (typeof s.fontWeight === 'number' && Number.isFinite(s.fontWeight)) out.fontWeight = Math.max(100, Math.min(1000, Math.round(s.fontWeight)))
  if (typeof s.italic === 'boolean') out.italic = s.italic
  if (typeof s.underline === 'boolean') out.underline = s.underline
  if (typeof s.scale === 'number' && Number.isFinite(s.scale)) out.scale = Math.max(MIN_RUN_SCALE, Math.min(MAX_RUN_SCALE, s.scale))
  return out
}

function styleOf(r: TextRunStyle): TextRunStyle {
  return cleanRunStyle(r)
}

function isEmptyStyle(s: TextRunStyle): boolean {
  return RUN_STYLE_KEYS.every((k) => s[k] === undefined)
}

function sameStyle(a: TextRunStyle, b: TextRunStyle): boolean {
  return RUN_STYLE_KEYS.every((k) => a[k] === b[k])
}

/**
 * Runs clamped to [0, length], integer, sorted, non-overlapping (a later run
 * wins where two overlap), empty styles dropped, touching equal runs merged.
 */
export function sanitizeRuns(runs: readonly TextRun[] | undefined, length: number): TextRun[] {
  if (!runs?.length || length <= 0) return []
  const per: (TextRunStyle | null)[] = new Array(length).fill(null)
  for (const r of runs) {
    if (!r || !Number.isFinite(r.start) || !Number.isFinite(r.end)) continue
    const s = Math.max(0, Math.min(length, Math.round(r.start)))
    const e = Math.max(0, Math.min(length, Math.round(r.end)))
    const st = styleOf(r)
    if (e <= s || isEmptyStyle(st)) continue
    for (let i = s; i < e; i++) per[i] = { ...(per[i] ?? {}), ...st }
  }
  return compress(per)
}

function compress(per: readonly (TextRunStyle | null)[]): TextRun[] {
  const out: TextRun[] = []
  for (let i = 0; i < per.length; i++) {
    const s = per[i]
    if (!s || isEmptyStyle(s)) continue
    const last = out[out.length - 1]
    if (last && last.end === i && sameStyle(last, s)) last.end = i + 1
    else out.push({ start: i, end: i + 1, ...s })
  }
  return out
}

/** The runs of a text, sanitized against its content (never mutates). */
export function textRuns(t: Pick<TextProps, 'content' | 'runs'>): TextRun[] {
  return t.runs?.length ? sanitizeRuns(t.runs, t.content.length) : []
}

/**
 * Set (or clear, with `undefined` values) style keys on [start, end) of the
 * text, returning the new run list. Other keys and other ranges are kept.
 */
export function setRunStyle(t: Pick<TextProps, 'content' | 'runs'>, start: number, end: number, patch: Partial<Record<RunStyleKey, unknown>>): TextRun[] {
  const len = t.content.length
  const s = Math.max(0, Math.min(len, Math.round(start)))
  const e = Math.max(0, Math.min(len, Math.round(end)))
  const per: (TextRunStyle | null)[] = new Array(len).fill(null)
  for (const r of textRuns(t)) for (let i = r.start; i < r.end; i++) per[i] = styleOf(r)
  const set = cleanRunStyle(patch as TextRunStyle)
  const clear = RUN_STYLE_KEYS.filter((k) => k in patch && patch[k] === undefined)
  for (let i = s; i < e; i++) {
    const cur: TextRunStyle = { ...(per[i] ?? {}), ...set }
    for (const k of clear) delete cur[k]
    per[i] = isEmptyStyle(cur) ? null : cur
  }
  return compress(per)
}

/** Remove every override on [start, end). */
export function clearRunStyle(t: Pick<TextProps, 'content' | 'runs'>, start: number, end: number): TextRun[] {
  const patch: Partial<Record<RunStyleKey, unknown>> = {}
  for (const k of RUN_STYLE_KEYS) patch[k] = undefined
  return setRunStyle(t, start, end, patch)
}

/** The override shared by every character of [start, end) for `key` (undefined when mixed or unset). */
export function runStyleOver(t: Pick<TextProps, 'content' | 'runs'>, start: number, end: number, key: RunStyleKey): TextRunStyle[RunStyleKey] | undefined {
  if (end <= start) return undefined
  const runs = textRuns(t)
  let value: TextRunStyle[RunStyleKey] | undefined
  for (let i = start; i < end; i++) {
    const r = runs.find((x) => x.start <= i && i < x.end)
    const v = r?.[key]
    if (i === start) value = v
    else if (v !== value) return undefined
  }
  return value
}

/**
 * Move runs from `oldContent` to `newContent`: one contiguous edit is found
 * (common prefix and suffix). Text typed inside a run joins it; text typed at
 * a run's edges does not; deleted text takes its share of the run with it.
 */
export function remapRuns(runs: readonly TextRun[] | undefined, oldContent: string, newContent: string): TextRun[] {
  if (!runs?.length) return []
  if (oldContent === newContent) return sanitizeRuns(runs, newContent.length)
  let p = 0
  const maxP = Math.min(oldContent.length, newContent.length)
  while (p < maxP && oldContent.charCodeAt(p) === newContent.charCodeAt(p)) p++
  let s = 0
  while (s < oldContent.length - p && s < newContent.length - p && oldContent.charCodeAt(oldContent.length - 1 - s) === newContent.charCodeAt(newContent.length - 1 - s)) s++
  const oldEnd = oldContent.length - s
  const newEnd = newContent.length - s
  const delta = newContent.length - oldContent.length
  const mapStart = (o: number) => (o >= oldEnd ? o + delta : o <= p ? o : newEnd)
  const mapEnd = (o: number) => (o <= p ? o : o >= oldEnd ? o + delta : p)
  const moved = sanitizeRuns(runs, oldContent.length).map((r) => ({ ...r, start: mapStart(r.start), end: mapEnd(r.end) }))
  return sanitizeRuns(moved, newContent.length)
}

/** Piece of [start, end) with one style (null = the clip's own style). */
export interface RunSegment {
  start: number
  end: number
  style: TextRunStyle | null
}

/** Split [start, end) at run boundaries. */
export function runSegments(runs: readonly TextRun[], start: number, end: number): RunSegment[] {
  if (end <= start) return []
  const out: RunSegment[] = []
  let at = start
  for (const r of runs) {
    if (r.end <= at) continue
    if (r.start >= end) break
    if (r.start > at) out.push({ start: at, end: r.start, style: null })
    const s = Math.max(at, r.start)
    const e = Math.min(end, r.end)
    out.push({ start: s, end: e, style: styleOf(r) })
    at = e
  }
  if (at < end) out.push({ start: at, end, style: null })
  return out
}

/** Style override at offset `i` (null = none). */
export function runStyleAt(runs: readonly TextRun[], i: number): TextRunStyle | null {
  for (const r of runs) if (r.start <= i && i < r.end) return styleOf(r)
  return null
}

/** The clip's text props with a run's overrides applied (scale stays separate). */
export function styledProps<T extends TextProps>(t: T, s: TextRunStyle | null): T {
  if (!s) return t
  return {
    ...t,
    color: s.color ?? t.color,
    fontFamily: s.fontFamily ?? t.fontFamily,
    fontWeight: s.fontWeight ?? t.fontWeight,
    italic: s.italic ?? t.italic,
    underline: s.underline ?? t.underline,
    gradient: s.color ? null : t.gradient,
    texture: s.color ? null : t.texture
  }
}

/** Keep runs inside a slice [from, to) of the content, re-based to 0 (caption split). */
export function sliceRuns(runs: readonly TextRun[] | undefined, from: number, to: number): TextRun[] {
  if (!runs?.length) return []
  return sanitizeRuns(
    runs.map((r) => ({ ...r, start: Math.max(r.start, from) - from, end: Math.min(r.end, to) - from })),
    Math.max(0, to - from)
  )
}

/** [start, end) of every whitespace-separated word of `text`. */
function wordSpans(text: string): [number, number][] {
  const out: [number, number][] = []
  const re = /\S+/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) out.push([m.index, m.index + m[0].length])
  return out
}

/**
 * Carry runs over word by word: words `[firstWord, firstWord + count)` of
 * `oldContent` reappear as words `[newFirstWord, …)` of `newContent` (caption
 * split / merge, which rebuild the text from words). Styling inside each word
 * moves with it; styling of the whitespace between words is dropped.
 */
export function projectWordRuns(oldContent: string, runs: readonly TextRun[] | undefined, firstWord: number, count: number, newContent: string, newFirstWord = 0): TextRun[] {
  const src = sanitizeRuns(runs, oldContent.length)
  if (!src.length) return []
  const a = wordSpans(oldContent)
  const b = wordSpans(newContent)
  const out: TextRun[] = []
  for (let k = 0; k < count; k++) {
    const o = a[firstWord + k]
    const n = b[newFirstWord + k]
    if (!o || !n || o[1] - o[0] !== n[1] - n[0]) continue
    for (const r of src) {
      const s = Math.max(r.start, o[0])
      const e = Math.min(r.end, o[1])
      if (e > s) out.push({ ...r, start: n[0] + s - o[0], end: n[0] + e - o[0] })
    }
  }
  return sanitizeRuns(out, newContent.length)
}

/** Runs after some words were removed from the text (`remove` = old word indices); kept words keep their styling. */
export function runsAfterWordRemoval(oldContent: string, runs: readonly TextRun[] | undefined, remove: ReadonlySet<number>, newContent: string): TextRun[] {
  if (!runs?.length) return []
  const total = wordSpans(oldContent).length
  const out: TextRun[] = []
  let j = 0
  for (let i = 0; i < total; i++) {
    if (remove.has(i)) continue
    out.push(...projectWordRuns(oldContent, runs, i, 1, newContent, j++))
  }
  return sanitizeRuns(out, newContent.length)
}
