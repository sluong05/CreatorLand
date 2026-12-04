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
import { drawShapeLayer, drawTextLayer } from '../text/drawText'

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
    case 'shape':
      drawShapeLayer(c, L, H)
      break
    case 'text':
      drawTextLayer(c, L, H)
      break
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
