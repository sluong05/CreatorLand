/**
 * Canvas 2D drawing of text and shape layers, shared by the preview
 * compositor and the exporter (which renders frames with the same code).
 *
 * Contract with the compositor: before calling, the context's origin is at the
 * layer CENTER with the layer's position, rotation, flips, opacity, blend mode,
 * transition offsets and canvas scale already applied. The layer box is
 * L.box.width × L.box.height around the origin. These functions only draw the
 * layer's own content (fill, stroke, background box, shadow, reveal).
 */
import type { VisualLayer } from '@core/composition/resolve'
import { revealLines, type ArcGlyph } from '@core/text/layout'
import type { Shadow } from '@core/model/types'
import { fontString, layoutTextCanvas } from '../preview/textLayout'

/** CSS color with extra alpha (supports #rgb, #rrggbb, #rrggbbaa; other formats pass through). */
export function withAlpha(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha))
  const m = /^#([0-9a-f]{3,8})$/i.exec(color.trim())
  if (!m) return color
  let hex = m[1]
  if (hex.length === 3) hex = [...hex].map((ch) => ch + ch).join('')
  if (hex.length !== 6 && hex.length !== 8) return color
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  const base = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
  return `rgba(${r}, ${g}, ${b}, ${+(base * a).toFixed(4)})`
}

function applyShadow(c: CanvasRenderingContext2D, s: Shadow, H: number): void {
  if (!s.enabled) return
  c.shadowColor = withAlpha(s.color, s.opacity)
  c.shadowBlur = s.blur * H
  c.shadowOffsetX = s.offsetX * H
  c.shadowOffsetY = s.offsetY * H
}

function clearShadow(c: CanvasRenderingContext2D): void {
  c.shadowColor = 'transparent'
  c.shadowBlur = 0
  c.shadowOffsetX = 0
  c.shadowOffsetY = 0
}

/** Draw a text layer (line breaks use the same layout the resolver measured with). */
export function drawTextLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number): void {
  const t = L.text
  if (!t) return
  const layout = layoutTextCanvas(t, L.textCanvasWidth ?? (H * 16) / 9, H)
  const { px, lineHeightPx } = layout
  const nw = Math.max(1, L.sourceWidth || layout.width)
  const nh = Math.max(1, L.sourceHeight || layout.height)
  c.save()
  // The box may be scaled by the transform; draw at natural size and scale the context.
  c.scale(L.box.width / nw, L.box.height / nh)
  if (t.background.enabled && t.background.opacity > 0) {
    const pad = t.background.padding * px
    const w = nw + pad * 2
    const h = nh + pad * 2
    c.save()
    c.fillStyle = withAlpha(t.background.color, t.background.opacity)
    c.beginPath()
    c.roundRect(-w / 2, -h / 2, w, h, Math.max(0, Math.min(t.background.radius * px, w / 2, h / 2)))
    c.fill()
    c.restore()
  }
  c.font = fontString(t, px)
  c.letterSpacing = `${t.letterSpacing * px}px`
  c.textBaseline = 'middle'
  c.textAlign = t.align
  c.lineJoin = 'round'
  c.miterLimit = 2
  if (layout.glyphs) {
    drawArcGlyphs(c, t, layout.glyphs, px, H, L.textReveal ?? 1)
    c.restore()
    return
  }
  const ax = t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 : 0
  const lines = revealLines(layout, L.textReveal ?? 1)
  const lineY = (i: number) => -nh / 2 + lineHeightPx * (i + 0.5)
  // Pass 1: outline (with the shadow, so the shadow follows the outlined shape).
  if (t.stroke.enabled && t.stroke.width > 0) {
    c.save()
    applyShadow(c, t.shadow, H)
    c.lineWidth = t.stroke.width * px
    c.strokeStyle = t.stroke.color
    lines.forEach((line, i) => line && c.strokeText(line, ax, lineY(i)))
    c.restore()
  }
  // Pass 2: fill (gets the shadow only when there is no outline).
  c.save()
  if (!t.stroke.enabled) applyShadow(c, t.shadow, H)
  else clearShadow(c)
  c.fillStyle = t.color
  lines.forEach((line, i) => {
    if (!line) return
    c.fillText(line, ax, lineY(i))
    if (t.underline) {
      const w = c.measureText(line).width
      const x0 = t.align === 'left' ? ax : t.align === 'right' ? ax - w : ax - w / 2
      c.fillRect(x0, lineY(i) + px * 0.42, w, Math.max(1, px * 0.06))
    }
  })
  c.restore()
  c.restore()
}

/** Curved text: each character placed and rotated on its arc (same two passes as straight text). */
function drawArcGlyphs(c: CanvasRenderingContext2D, t: NonNullable<VisualLayer['text']>, glyphs: ArcGlyph[], px: number, H: number, reveal: number): void {
  const shown = reveal >= 1 ? glyphs.length : Math.floor(Math.max(0, reveal) * glyphs.length)
  const visible = glyphs.slice(0, shown).filter((g) => g.ch.trim() !== '')
  c.letterSpacing = '0px' // advances already include letter spacing
  c.textAlign = 'center'
  const each = (draw: (g: ArcGlyph) => void) => {
    for (const g of visible) {
      c.save()
      c.translate(g.x, g.y)
      c.rotate(g.rotation)
      draw(g)
      c.restore()
    }
  }
  if (t.stroke.enabled && t.stroke.width > 0) {
    c.save()
    applyShadow(c, t.shadow, H)
    c.lineWidth = t.stroke.width * px
    c.strokeStyle = t.stroke.color
    each((g) => c.strokeText(g.ch, 0, 0))
    c.restore()
  }
  c.save()
  if (!t.stroke.enabled) applyShadow(c, t.shadow, H)
  else clearShadow(c)
  c.fillStyle = t.color
  each((g) => {
    c.fillText(g.ch, 0, 0)
    if (t.underline) {
      const w = c.measureText(g.ch).width
      c.fillRect(-w / 2 - 0.5, px * 0.42, w + 1, Math.max(1, px * 0.06))
    }
  })
  c.restore()
}

function starPath(c: CanvasRenderingContext2D, w: number, h: number, points = 5, inner = 0.45): void {
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 1 : inner
    const a = -Math.PI / 2 + (i * Math.PI) / points
    const x = (Math.cos(a) * r * w) / 2
    const y = (Math.sin(a) * r * h) / 2
    if (i === 0) c.moveTo(x, y)
    else c.lineTo(x, y)
  }
  c.closePath()
}

function arrowPath(c: CanvasRenderingContext2D, w: number, h: number): void {
  const x0 = -w / 2
  const x1 = w / 2
  const head = Math.min(w * 0.4, h * 1.1)
  const shaft = h * 0.18
  c.moveTo(x0, -shaft)
  c.lineTo(x1 - head, -shaft)
  c.lineTo(x1 - head, -h / 2)
  c.lineTo(x1, 0)
  c.lineTo(x1 - head, h / 2)
  c.lineTo(x1 - head, shaft)
  c.lineTo(x0, shaft)
  c.closePath()
}

/** Draw a shape layer filling its box. */
export function drawShapeLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number): void {
  const s = L.shape
  if (!s) return
  const w = L.box.width
  const h = L.box.height
  const x = -w / 2
  const y = -h / 2
  c.save()
  c.beginPath()
  switch (s.kind) {
    case 'ellipse':
      c.ellipse(0, 0, Math.abs(w) / 2, Math.abs(h) / 2, 0, 0, Math.PI * 2)
      break
    case 'triangle':
      c.moveTo(0, y)
      c.lineTo(x + w, y + h)
      c.lineTo(x, y + h)
      c.closePath()
      break
    case 'star':
      starPath(c, w, h)
      break
    case 'arrow':
      arrowPath(c, w, h)
      break
    case 'line': {
      // A line across the box's width; thickness = stroke width, or the box height if no stroke.
      const thickness = s.stroke.enabled ? Math.max(1, s.stroke.width * H) : Math.max(1, Math.abs(h))
      c.fillStyle = s.fill ?? s.stroke.color
      c.fillRect(x, -thickness / 2, w, thickness)
      c.restore()
      return
    }
    default:
      c.roundRect(x, y, w, h, Math.max(0, Math.min(s.cornerRadius * Math.min(Math.abs(w), Math.abs(h)), Math.abs(w) / 2, Math.abs(h) / 2)))
  }
  if (s.fill) {
    c.fillStyle = s.fill
    c.fill()
  }
  if (s.stroke.enabled && s.stroke.width > 0) {
    c.lineWidth = s.stroke.width * H
    c.strokeStyle = s.stroke.color
    c.lineJoin = 'round'
    c.stroke()
  }
  c.restore()
}
