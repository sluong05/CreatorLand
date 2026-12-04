/**
 * Canvas 2D renderer for a ResolvedFrame (phase-1 compositor).
 *
 * Draws background, images, text and shapes with transform, crop, opacity,
 * flips, rotation and blend modes. Video layers are drawn by the preview
 * module once decoding/sync exists (phase 4); until then they render as a
 * labelled placeholder so layout and layering are visible.
 */
import type { ResolvedFrame, VisualLayer } from '@core/composition/resolve'
import type { BlendMode } from '@core/model/types'
import { api } from '../../platform/api'
import { fontString } from './textLayout'

const BLEND: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color-dodge': 'color-dodge',
  'color-burn': 'color-burn',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  add: 'lighter'
}

const images = new Map<string, HTMLImageElement>()

/** Image element for a media path; triggers `onLoad` once it's ready to draw. */
function imageFor(path: string, onLoad: () => void): HTMLImageElement | null {
  let img = images.get(path)
  if (!img) {
    img = new Image()
    img.decoding = 'async'
    img.crossOrigin = 'anonymous' // keeps the canvas untainted (export reads pixels back)
    img.src = api.media.urlFor(path)
    img.onload = onLoad
    images.set(path, img)
  }
  return img.complete && img.naturalWidth > 0 ? img : null
}

export interface DrawContext {
  /** Media path lookup by mediaId. */
  pathFor(mediaId: string): string | undefined
  /** Called when an async resource finished loading and a redraw is useful. */
  invalidate(): void
}

function roundedRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath()
  c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)))
}

function drawLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number, dc: DrawContext) {
  const { box } = L
  const w = box.width
  const h = box.height
  c.save()
  c.globalAlpha = L.opacity
  c.globalCompositeOperation = BLEND[L.blendMode]
  c.translate(box.cx, box.cy)
  c.rotate((box.rotation * Math.PI) / 180)
  c.scale(box.flipH ? -1 : 1, box.flipV ? -1 : 1)
  const x = -w / 2
  const y = -h / 2
  const radius = L.cornerRadius * Math.min(w, h)
  if (L.shadow.enabled) {
    c.shadowColor = L.shadow.color
    c.shadowBlur = L.shadow.blur * H
    c.shadowOffsetX = L.shadow.offsetX * H
    c.shadowOffsetY = L.shadow.offsetY * H
  }
  if (radius > 0 && L.type !== 'text') {
    roundedRect(c, x, y, w, h, radius)
    c.clip()
  }
  if (L.backgroundColor && L.type !== 'text') {
    c.fillStyle = L.backgroundColor
    c.fillRect(x, y, w, h)
  }
  switch (L.type) {
    case 'image': {
      const path = L.mediaId ? dc.pathFor(L.mediaId) : undefined
      const img = path ? imageFor(path, dc.invalidate) : null
      if (img) {
        const sw = img.naturalWidth
        const sh = img.naturalHeight
        const sx = L.crop.left * sw
        const sy = L.crop.top * sh
        c.drawImage(img, sx, sy, sw * (1 - L.crop.left - L.crop.right), sh * (1 - L.crop.top - L.crop.bottom), x, y, w, h)
      } else {
        c.fillStyle = '#2a2d33'
        c.fillRect(x, y, w, h)
      }
      break
    }
    case 'video': {
      c.fillStyle = '#1f3550'
      c.fillRect(x, y, w, h)
      c.shadowColor = 'transparent'
      c.fillStyle = 'rgba(255,255,255,0.55)'
      c.font = `600 ${Math.max(12, H * 0.03)}px -apple-system, sans-serif`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText('Video (playback in phase 4)', 0, 0)
      break
    }
    case 'shape': {
      const s = L.shape!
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
      break
    }
    case 'text': {
      const t = L.text!
      const px = t.fontSize * H
      // Text box may be scaled by transform; draw at natural size and scale the context.
      const sx = L.sourceWidth > 0 ? w / L.sourceWidth : 1
      const sy = L.sourceHeight > 0 ? h / L.sourceHeight : 1
      c.scale(sx, sy)
      const nw = L.sourceWidth
      const nh = L.sourceHeight
      if (t.background.enabled) {
        const pad = t.background.padding * px
        c.save()
        c.globalAlpha *= t.background.opacity
        c.fillStyle = t.background.color
        roundedRect(c, -nw / 2 - pad, -nh / 2 - pad, nw + pad * 2, nh + pad * 2, t.background.radius * px)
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
      const lines = t.content.split('\n')
      const lh = px * t.lineHeight
      lines.forEach((line, i) => {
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
      break
    }
  }
  c.restore()
  if (L.border.enabled && L.type !== 'text') {
    c.save()
    c.globalAlpha = L.opacity
    c.translate(box.cx, box.cy)
    c.rotate((box.rotation * Math.PI) / 180)
    c.lineWidth = L.border.width * H
    c.strokeStyle = L.border.color
    roundedRect(c, x, y, w, h, radius)
    c.stroke()
    c.restore()
  }
  if (L.transition?.tintColor && L.transition.tintAmount > 0) {
    c.save()
    c.globalAlpha = L.transition.tintAmount
    c.fillStyle = L.transition.tintColor
    c.fillRect(0, 0, c.canvas.width * 10, c.canvas.height * 10)
    c.restore()
  }
}

/** Draw `frame` into a canvas whose backing store is frame.width × frame.height × `scale`. */
export function drawFrame(c: CanvasRenderingContext2D, frame: ResolvedFrame, scale: number, dc: DrawContext): void {
  c.setTransform(scale, 0, 0, scale, 0, 0)
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'
  c.fillStyle = frame.background.type === 'color' ? frame.background.color : '#000000'
  c.fillRect(0, 0, frame.width, frame.height)
  for (const layer of frame.layers) drawLayer(c, layer, frame.height, dc)
}
