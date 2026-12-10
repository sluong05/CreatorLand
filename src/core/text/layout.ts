/**
 * Text block layout shared by the resolver (box size), the preview and the
 * exporter (drawing). Measuring is injected so the core stays DOM-free: the
 * renderer passes a canvas-based measurer, tests pass an estimate. As long as
 * preview and export pass the same measurer, line breaks are identical.
 */
import type { TextCase, TextProps, TextRun, TextRunStyle } from '../model/types'
import { runSegments, textRuns } from './runs'

/** Width in px of `line` drawn with the block's font at `px` size (letter spacing included). */
export type MeasureLine = (line: string) => number

/**
 * Width of `text` drawn with a style run's overrides (font, weight, italic,
 * size scale). Needed only when the text has style runs; without it runs are
 * measured with the plain measurer times their scale.
 */
export type MeasureStyled = (text: string, style: TextRunStyle) => number

export interface TextLine {
  text: string
  width: number
  /** Offset of the line's first character in the displayed text (= in `content`, see displayText). */
  start?: number
  /** Center of the line from the top of the block, and its height (taller when a run is scaled up). */
  y?: number
  height?: number
}

export interface TextBlockLayout {
  lines: TextLine[]
  /** Size of the text block in canvas px (without background padding). */
  width: number
  height: number
  /** Font size in canvas px. */
  px: number
  lineHeightPx: number
  /** Total number of characters across lines (for typewriter reveal). */
  charCount: number
  /**
   * Curved text only: every character (in reading order, newlines excluded)
   * with its center and rotation, relative to the CENTER of the block. Drawn
   * one by one; the typewriter reveal shows the first N.
   */
  glyphs?: ArcGlyph[]
  /** Vertical text: glyphs are upright (rotation 0) and stacked in columns. */
  vertical?: boolean
}

export interface ArcGlyph {
  ch: string
  x: number
  y: number
  /** Rotation in radians (clockwise, canvas convention). */
  rotation: number
  line: number
  /** Offset of the character in the displayed text (style runs). */
  index?: number
}

/** Arc the widest line spans at curve = ±1. */
export const MAX_CURVE_ANGLE = Math.PI * 1.5

/** Curve amount clamped to -1..1 (0 when unset). Tiny values count as straight. */
export function textCurve(t: TextProps): number {
  const c = t.curve ?? 0
  return Math.abs(c) < 0.005 ? 0 : Math.max(-1, Math.min(1, c))
}

/** The case transform in effect (`textCase`, else the legacy `uppercase` flag). */
export function textCaseOf(t: Pick<TextProps, 'textCase' | 'uppercase'>): TextCase {
  return t.textCase ?? (t.uppercase ? 'upper' : 'none')
}

/**
 * Apply a case transform. Title case capitalises the first letter of every
 * word and leaves the rest alone (so "iPhone" survives). With `keepLength`,
 * characters whose case form has a different length (ß → SS) are left as they
 * are, so offsets (style runs) still line up with the content.
 */
export function applyCase(text: string, mode: TextCase, keepLength = false): string {
  if (mode === 'none') return text
  const one = (ch: string, up: boolean) => {
    const c = up ? ch.toUpperCase() : ch.toLowerCase()
    return keepLength && c.length !== ch.length ? ch : c
  }
  if (mode === 'title') {
    let out = ''
    let start = true
    for (const ch of text) {
      const letter = /[\p{L}\p{N}]/u.test(ch)
      out += letter && start ? one(ch, true) : ch
      start = !letter && !/['’]/.test(ch)
    }
    return out
  }
  if (!keepLength) return mode === 'upper' ? text.toUpperCase() : text.toLowerCase()
  let out = ''
  for (const ch of text) out += one(ch, mode === 'upper')
  return out
}

/** The text as it should be drawn (case transform applied). Same length as `content` when the text has style runs. */
export function displayText(t: TextProps): string {
  return applyCase(t.content, textCaseOf(t), !!t.runs?.length)
}

/** Measures [a, b) of the displayed text (style runs taken into account). */
type MeasureRange = (a: number, b: number) => number

interface Span {
  start: number
  end: number
}

/**
 * Greedy word wrap of one paragraph `[p0, p1)` of `text`. Words longer than
 * `max` are broken by character. Returns line spans (no leading spaces; trailing
 * spaces trimmed).
 */
function wrapParagraph(text: string, p0: number, p1: number, max: number, measure: MeasureRange): Span[] {
  if (!(max > 0) || measure(p0, p1) <= max) return [{ start: p0, end: p1 }]
  const isSpaceAt = (i: number) => /\s/.test(text[i])
  const trimEnd = (sp: Span): Span => {
    let e = sp.end
    while (e > sp.start && isSpaceAt(e - 1)) e--
    return { start: sp.start, end: e }
  }
  // Tokens: runs of spaces and runs of non-spaces.
  const tokens: Span[] = []
  for (let i = p0; i < p1; ) {
    const sp = isSpaceAt(i)
    let j = i + 1
    while (j < p1 && isSpaceAt(j) === sp) j++
    tokens.push({ start: i, end: j })
    i = j
  }
  const out: Span[] = []
  let cur: Span | null = null
  const pushLong = (tok: Span): Span => {
    // Break an over-long word into chunks that fit (by code point).
    let cs = tok.start
    let i = tok.start
    while (i < tok.end) {
      const step = text.codePointAt(i)! > 0xffff ? 2 : 1
      if (i > cs && measure(cs, i + step) > max) {
        out.push({ start: cs, end: i })
        cs = i
      }
      i += step
    }
    return { start: cs, end: tok.end }
  }
  for (const tok of tokens) {
    const space = isSpaceAt(tok.start)
    if (!cur) {
      if (space) continue // no leading spaces on a wrapped line
      cur = measure(tok.start, tok.end) > max ? pushLong(tok) : { ...tok }
      continue
    }
    const next: Span = { start: cur.start, end: tok.end }
    const t = trimEnd(next)
    if (measure(t.start, t.end) <= max) cur = next
    else if (space) {
      out.push(trimEnd(cur))
      cur = null
    } else {
      out.push(trimEnd(cur))
      cur = measure(tok.start, tok.end) > max ? pushLong(tok) : { ...tok }
    }
  }
  if (cur || out.length === 0) out.push(trimEnd(cur ?? { start: p0, end: p0 }))
  return out
}

/** A range measurer over `text`: plain, or split at style runs. */
function rangeMeasurer(text: string, runs: readonly TextRun[], measure: MeasureLine, styled?: MeasureStyled): MeasureRange {
  if (!runs.length) return (a, b) => measure(text.slice(a, b))
  return (a, b) => {
    let w = 0
    for (const seg of runSegments(runs, a, b)) {
      const part = text.slice(seg.start, seg.end)
      if (!seg.style) w += measure(part)
      else if (styled) w += styled(part, seg.style)
      else w += measure(part) * (seg.style.scale ?? 1)
    }
    return w
  }
}

/** Largest run scale on [a, b) (1 when none is bigger). */
function maxScale(runs: readonly TextRun[], a: number, b: number): number {
  let m = 1
  for (const r of runs) if (r.start < b && r.end > a && (r.scale ?? 1) > m) m = r.scale ?? 1
  return m
}

export function layoutText(t: TextProps, canvasWidth: number, canvasHeight: number, measure: MeasureLine, styled?: MeasureStyled): TextBlockLayout {
  const px = t.fontSize * canvasHeight
  const lineHeightPx = px * t.lineHeight
  const text = displayText(t)
  const runs = textRuns(t)
  const range = rangeMeasurer(text, runs, measure, styled)
  if (t.direction === 'vertical') return layoutVertical(t, text, runs, px, lineHeightPx, range)
  const max = t.wrapWidth && t.wrapWidth > 0 ? t.wrapWidth * canvasWidth : 0
  const lines: TextLine[] = []
  let p0 = 0
  let top = 0
  for (const para of text.split('\n')) {
    for (const sp of wrapParagraph(text, p0, p0 + para.length, max, range)) {
      const height = lineHeightPx * maxScale(runs, sp.start, sp.end)
      lines.push({ text: text.slice(sp.start, sp.end), width: range(sp.start, sp.end), start: sp.start, y: top + height / 2, height })
      top += height
    }
    p0 += para.length + 1
  }
  const width = Math.max(1, ...lines.map((l) => l.width))
  const curve = textCurve(t)
  if (curve !== 0) return layoutArc(lines, curve, t.align, px, lineHeightPx, range)
  return {
    lines,
    width: Math.ceil(width),
    height: Math.ceil(Math.max(lineHeightPx, top)),
    px,
    lineHeightPx,
    charCount: lines.reduce((n, l) => n + [...l.text].length, 0)
  }
}

/**
 * Vertical text: every line of the text becomes a column (first column on the
 * left), one character per row. Rows are `px × (1 + letterSpacing)` apart
 * (scaled runs take more room); columns are one line height wide. Alignment:
 * left = top, center = middle, right = bottom of the tallest column.
 */
function layoutVertical(t: TextProps, text: string, runs: readonly TextRun[], px: number, lineHeightPx: number, range: MeasureRange): TextBlockLayout {
  const rowBase = px * Math.max(0.2, 1 + t.letterSpacing)
  const cols: { chars: { ch: string; index: number; h: number; w: number }[]; h: number; start: number; text: string }[] = []
  let p0 = 0
  for (const para of text.split('\n')) {
    const chars: { ch: string; index: number; h: number; w: number }[] = []
    let i = p0
    for (const ch of para) {
      const scale = maxScale(runs, i, i + ch.length)
      chars.push({ ch, index: i, h: rowBase * scale, w: ch.trim() ? range(i, i + ch.length) : 0 })
      i += ch.length
    }
    cols.push({ chars, h: chars.reduce((n, c) => n + c.h, 0), start: p0, text: para })
    p0 += para.length + 1
  }
  const colW = cols.map((c) => Math.max(lineHeightPx, ...c.chars.map((ch) => ch.w)))
  const width = Math.max(1, colW.reduce((a, b) => a + b, 0))
  const height = Math.max(lineHeightPx, ...cols.map((c) => c.h))
  const glyphs: ArcGlyph[] = []
  let x = -width / 2
  cols.forEach((col, li) => {
    const cx = x + colW[li] / 2
    let y = -height / 2 + (t.align === 'center' ? (height - col.h) / 2 : t.align === 'right' ? height - col.h : 0)
    for (const g of col.chars) {
      glyphs.push({ ch: g.ch, x: cx, y: y + g.h / 2, rotation: 0, line: li, index: g.index })
      y += g.h
    }
    x += colW[li]
  })
  const lines: TextLine[] = cols.map((c, i) => ({ text: c.text, width: colW[i], start: c.start, y: height / 2, height }))
  return {
    lines,
    width: Math.ceil(width),
    height: Math.ceil(height),
    px,
    lineHeightPx,
    charCount: glyphs.length,
    glyphs,
    vertical: true
  }
}

/**
 * Lay the lines out along concentric arcs. Positive curve: the circle's center
 * is below the text and the first line is outermost; negative: center above,
 * first line innermost. The widest line spans |curve| × MAX_CURVE_ANGLE.
 * Character advances come from prefix measurements so kerning and letter
 * spacing match the straight layout.
 */
function layoutArc(lines: TextLine[], curve: number, align: TextProps['align'], px: number, lineHeightPx: number, range: MeasureRange): TextBlockLayout {
  const n = Math.max(1, lines.length)
  const maxW = Math.max(1, ...lines.map((l) => l.width))
  const up = curve > 0
  const angle = Math.abs(curve) * MAX_CURVE_ANGLE
  // Radius of the line that sets the angle (the outermost for arch-up, innermost for arch-down).
  let r0 = maxW / angle
  if (up) r0 = Math.max(r0, (n - 1) * lineHeightPx + lineHeightPx) // keep inner lines off the center
  const radius = (i: number) => (up ? r0 - i * lineHeightPx : r0 + i * lineHeightPx)
  // Geometry with the circle's center at the origin, y down.
  const glyphs: ArcGlyph[] = []
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const extend = (x: number, y: number) => {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  // Point at arc length s along a circle of radius r (s = 0 at the top/bottom of the circle).
  const at = (r: number, s: number): [number, number, number] => {
    const phi = s / r
    return up ? [r * Math.sin(phi), -r * Math.cos(phi), phi] : [r * Math.sin(phi), r * Math.cos(phi), -phi]
  }
  lines.forEach((line, i) => {
    const r = radius(i)
    const start = align === 'left' ? -maxW / 2 : align === 'right' ? maxW / 2 - line.width : -line.width / 2
    // Bounds: sample the band this line occupies (radius ± half a line).
    const steps = 24
    for (let k = 0; k <= steps; k++) {
      const s = start + (line.width * k) / steps
      for (const rr of [r - lineHeightPx / 2, r + lineHeightPx / 2]) {
        const phi = s / r
        extend(rr * Math.sin(phi), up ? -rr * Math.cos(phi) : rr * Math.cos(phi))
      }
    }
    const chars = [...line.text]
    const l0 = line.start ?? 0
    let prev = 0
    let off = 0
    for (const ch of chars) {
      off += ch.length
      const adv = range(l0, l0 + off)
      const [x, y, rotation] = at(r, start + (prev + adv) / 2)
      glyphs.push({ ch, x, y, rotation, line: i, index: l0 + off - ch.length })
      prev = adv
    }
  })
  if (!Number.isFinite(minX)) {
    minX = minY = -px / 2
    maxX = maxY = px / 2
  }
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  for (const g of glyphs) {
    g.x -= cx
    g.y -= cy
  }
  return {
    lines,
    width: Math.ceil(Math.max(1, maxX - minX)),
    height: Math.ceil(Math.max(1, maxY - minY)),
    px,
    lineHeightPx,
    charCount: glyphs.length,
    glyphs
  }
}

/** Rough measurer for tests / headless use (no fonts available). */
export function estimateMeasure(t: TextProps, canvasHeight: number): MeasureLine {
  const px = t.fontSize * canvasHeight
  return (line) => [...line].length * px * (0.55 + t.letterSpacing)
}

/**
 * Lines with only the first `reveal` fraction of characters visible
 * (typewriter animation). reveal >= 1 returns the lines unchanged.
 */
export function revealLines(layout: TextBlockLayout, reveal: number): string[] {
  if (reveal >= 1) return layout.lines.map((l) => l.text)
  let left = Math.floor(Math.max(0, reveal) * layout.charCount)
  return layout.lines.map((l) => {
    const chars = [...l.text]
    const take = Math.min(chars.length, left)
    left -= take
    return chars.slice(0, take).join('')
  })
}
