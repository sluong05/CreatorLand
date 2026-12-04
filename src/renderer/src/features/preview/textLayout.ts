/**
 * Canvas-based text measurement. Preview passes `measureText` to resolveFrame
 * and the exporter must use the same function (it renders text with the same
 * canvas code), so text boxes and line breaks are identical in both.
 */
import { layoutText, type MeasureLine, type TextBlockLayout } from '@core/text/layout'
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

export function layoutTextCanvas(t: TextProps, canvasWidth: number, canvasHeight: number): TextBlockLayout {
  return layoutText(t, canvasWidth, canvasHeight, canvasMeasure(t, t.fontSize * canvasHeight))
}

export function measureText(t: TextProps, canvasHeight: number, canvasWidth = (canvasHeight * 16) / 9): { width: number; height: number } {
  const l = layoutTextCanvas(t, canvasWidth, canvasHeight)
  return { width: l.width, height: l.height }
}
