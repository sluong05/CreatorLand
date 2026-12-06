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
  /**
   * Curved text only: every character (in reading order, newlines excluded)
   * with its center and rotation, relative to the CENTER of the block. Drawn
   * one by one; the typewriter reveal shows the first N.
   */
  glyphs?: ArcGlyph[]
}

export interface ArcGlyph {
  ch: string
  x: number
  y: number
  /** Rotation in radians (clockwise, canvas convention). */
  rotation: number
  line: number
}

/** Arc the widest line spans at curve = ±1. */
export const MAX_CURVE_ANGLE = Math.PI * 1.5

/** Curve amount clamped to -1..1 (0 when unset). Tiny values count as straight. */
export function textCurve(t: TextProps): number {
  const c = t.curve ?? 0
  return Math.abs(c) < 0.005 ? 0 : Math.max(-1, Math.min(1, c))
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
  const curve = textCurve(t)
  if (curve !== 0) return layoutArc(lines, curve, t.align, px, lineHeightPx, measure)
  return {
    lines,
    width: Math.ceil(width),
    height: Math.ceil(Math.max(1, lines.length) * lineHeightPx),
    px,
    lineHeightPx,
    charCount: lines.reduce((n, l) => n + [...l.text].length, 0)
  }
}

/**
 * Lay the lines out along concentric arcs. Positive curve: the circle's center
 * is below the text and the first line is outermost; negative: center above,
 * first line innermost. The widest line spans |curve| × MAX_CURVE_ANGLE.
 * Character advances come from prefix measurements so kerning and letter
 * spacing match the straight layout.
 */
function layoutArc(lines: TextLine[], curve: number, align: TextProps['align'], px: number, lineHeightPx: number, measure: MeasureLine): TextBlockLayout {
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
    let prev = 0
    let prefix = ''
    for (const ch of chars) {
      prefix += ch
      const adv = measure(prefix)
      const [x, y, rotation] = at(r, start + (prev + adv) / 2)
      glyphs.push({ ch, x, y, rotation, line: i })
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
