/**
 * Text block layout shared by the resolver (box size), the preview and the
 * exporter (drawing). Measuring is injected so the core stays DOM-free: the
 * renderer passes a canvas-based measurer, tests pass an estimate. As long as
 * preview and export pass the same measurer, line breaks are identical.
 */
import type { TextProps } from '../model/types'

/** Width in px of `line` drawn with the block's font at `px` size (letter spacing included). */
export type MeasureLine = (line: string) => number

export interface TextLine {
  text: string
  width: number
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
}

/** The text as it should be drawn (case transform applied). */
export function displayText(t: TextProps): string {
  return t.uppercase ? t.content.toUpperCase() : t.content
}

/** Greedy word wrap of one paragraph. Words longer than `max` are broken by character. */
function wrapParagraph(para: string, max: number, measure: MeasureLine): string[] {
  if (!(max > 0) || measure(para) <= max) return [para]
  const words = para.split(/(\s+)/).filter((w) => w.length > 0)
  const out: string[] = []
  let cur = ''
  const pushLong = (word: string) => {
    // Break an over-long word into chunks that fit.
    let chunk = ''
    for (const ch of word) {
      if (chunk && measure(chunk + ch) > max) {
        out.push(chunk)
        chunk = ch
      } else chunk += ch
    }
    return chunk
  }
  for (const w of words) {
    const isSpace = /^\s+$/.test(w)
    if (!cur) {
      if (isSpace) continue // no leading spaces on a wrapped line
      cur = measure(w) > max ? pushLong(w) : w
      continue
    }
    const next = cur + w
    if (measure(next.trimEnd()) <= max) {
      cur = next
    } else if (isSpace) {
      out.push(cur.trimEnd())
      cur = ''
    } else {
      out.push(cur.trimEnd())
      cur = measure(w) > max ? pushLong(w) : w
    }
  }
  if (cur || out.length === 0) out.push(cur.trimEnd())
  return out
}

export function layoutText(t: TextProps, canvasWidth: number, canvasHeight: number, measure: MeasureLine): TextBlockLayout {
  const px = t.fontSize * canvasHeight
  const lineHeightPx = px * t.lineHeight
  const max = t.wrapWidth && t.wrapWidth > 0 ? t.wrapWidth * canvasWidth : 0
  const lines: TextLine[] = []
  for (const para of displayText(t).split('\n')) {
    for (const text of wrapParagraph(para, max, measure)) lines.push({ text, width: measure(text) })
  }
  const width = Math.max(1, ...lines.map((l) => l.width))
  return {
    lines,
    width: Math.ceil(width),
    height: Math.ceil(Math.max(1, lines.length) * lineHeightPx),
    px,
    lineHeightPx,
    charCount: lines.reduce((n, l) => n + [...l.text].length, 0)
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
