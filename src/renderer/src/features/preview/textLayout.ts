/**
 * Canvas-based text measurement. Preview passes `measureText` to resolveFrame
 * and the exporter must use the same function (it renders text with the same
 * canvas code), so text boxes and line breaks are identical in both.
 */
import { layoutText, type MeasureLine, type MeasureStyled, type TextBlockLayout } from '@core/text/layout'
import { styledProps } from '@core/text/runs'
import type { TextProps } from '@core/model/types'

let ctx: CanvasRenderingContext2D | null = null

export function fontString(t: TextProps, px: number): string {
  return `${t.italic ? 'italic ' : ''}${t.fontWeight} ${px}px "${t.fontFamily}", -apple-system, "Helvetica Neue", sans-serif`
}

/** Line measurer for `t` at `px`, letter spacing included. */
export function canvasMeasure(t: TextProps, px: number): MeasureLine {
  ctx ??= document.createElement('canvas').getContext('2d')
  if (!ctx) return (line) => [...line].length * px * (0.55 + t.letterSpacing)
  const c = ctx
  const font = fontString(t, px)
  const spacing = `${t.letterSpacing * px}px`
  return (line) => {
    c.font = font
    c.letterSpacing = spacing
    return c.measureText(line).width
  }
}

/** Measurer for style-run pieces: the run's font, weight, italic and size scale. */
export function canvasMeasureStyled(t: TextProps, px: number): MeasureStyled {
  return (text, style) => canvasMeasure(styledProps(t, style), px * (style.scale ?? 1))(text)
}

export function layoutTextCanvas(t: TextProps, canvasWidth: number, canvasHeight: number): TextBlockLayout {
  const px = t.fontSize * canvasHeight
  return layoutText(t, canvasWidth, canvasHeight, canvasMeasure(t, px), t.runs?.length ? canvasMeasureStyled(t, px) : undefined)
}

export function measureText(t: TextProps, canvasHeight: number, canvasWidth = (canvasHeight * 16) / 9): { width: number; height: number } {
  const l = layoutTextCanvas(t, canvasWidth, canvasHeight)
  return { width: l.width, height: l.height }
}
