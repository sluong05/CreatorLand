/**
 * Canvas-based text measurement. Preview passes this to resolveFrame and the
 * exporter must use the same function (it renders text overlays with canvas),
 * so text boxes are identical in both.
 */
import type { TextProps } from '@core/model/types'

let ctx: CanvasRenderingContext2D | null = null

export function fontString(t: TextProps, px: number): string {
  return `${t.italic ? 'italic ' : ''}${t.fontWeight} ${px}px "${t.fontFamily}", -apple-system, "Helvetica Neue", sans-serif`
}

export function measureText(t: TextProps, canvasHeight: number): { width: number; height: number } {
  ctx ??= document.createElement('canvas').getContext('2d')
  const px = t.fontSize * canvasHeight
  const lines = t.content.split('\n')
  if (!ctx) return { width: px * 4, height: px * lines.length * t.lineHeight }
  ctx.font = fontString(t, px)
  ctx.letterSpacing = `${t.letterSpacing * px}px`
  const width = Math.max(1, ...lines.map((l) => ctx!.measureText(l).width))
  return { width: Math.ceil(width), height: Math.ceil(lines.length * px * t.lineHeight) }
}
