/**
 * Bridge to the text module's layer drawing. The compositor calls these with
 * the context already translated/rotated/flipped to the layer center and with
 * opacity + blend mode set; the box is L.box.width × L.box.height.
 *
 * TEMPORARY: this holds the phase-1 text/shape drawing until the text module's
 * features/text/drawText.ts lands; then this file just re-exports it.
 */
import type { VisualLayer } from '@core/composition/resolve'
import { fontString } from '../textLayout'

export function drawShapeLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number): void {
  const s = L.shape!
  const w = L.box.width
  const h = L.box.height
  const x = -w / 2
  const y = -h / 2
  c.beginPath()
  if (s.kind === 'ellipse') c.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
  else if (s.kind === 'triangle') {
    c.moveTo(0, y)
    c.lineTo(x + w, y + h)
    c.lineTo(x, y + h)
    c.closePath()
  } else c.roundRect(x, y, w, h, s.cornerRadius * Math.min(w, h))
  if (s.fill) {
    c.fillStyle = s.fill
    c.fill()
  }
  if (s.stroke.enabled) {
    c.lineWidth = s.stroke.width * H
    c.strokeStyle = s.stroke.color
    c.stroke()
  }
}

export function drawTextLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number): void {
  const t = L.text!
  const px = t.fontSize * H
  const w = L.box.width
  const h = L.box.height
  // Text box may be scaled by transform; draw at natural size and scale the context.
  c.scale(L.sourceWidth > 0 ? w / L.sourceWidth : 1, L.sourceHeight > 0 ? h / L.sourceHeight : 1)
  const nw = L.sourceWidth
  const nh = L.sourceHeight
  if (t.background.enabled) {
    const pad = t.background.padding * px
    c.save()
    c.globalAlpha *= t.background.opacity
    c.fillStyle = t.background.color
    c.beginPath()
    c.roundRect(-nw / 2 - pad, -nh / 2 - pad, nw + pad * 2, nh + pad * 2, Math.max(0, t.background.radius * px))
    c.fill()
    c.restore()
  }
  if (t.shadow.enabled) {
    c.shadowColor = t.shadow.color
    c.shadowBlur = t.shadow.blur * H
    c.shadowOffsetX = t.shadow.offsetX * H
    c.shadowOffsetY = t.shadow.offsetY * H
  }
  c.font = fontString(t, px)
  c.letterSpacing = `${t.letterSpacing * px}px`
  c.textBaseline = 'middle'
  c.textAlign = t.align
  const ax = t.align === 'left' ? -nw / 2 : t.align === 'right' ? nw / 2 : 0
  const lh = px * t.lineHeight
  t.content.split('\n').forEach((line, i) => {
    const ly = -nh / 2 + lh * (i + 0.5)
    if (t.stroke.enabled) {
      c.lineJoin = 'round'
      c.lineWidth = t.stroke.width * px
      c.strokeStyle = t.stroke.color
      c.strokeText(line, ax, ly)
    }
    c.fillStyle = t.color
    c.fillText(line, ax, ly)
  })
}
