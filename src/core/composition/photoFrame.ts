/**
 * Decorative photo frames (PH-018): drawn around a picture layer, behind it,
 * in the layer's own transform (they move, scale and turn with it). Original
 * generated designs, no bundled artwork:
 *
 *  - instant: a wide bottom border like an instant-camera print;
 *  - film: black film-strip bands above and below with sprocket holes;
 *  - gallery: a deep moulding with a thin light inner line (mat);
 *  - card: an even rounded border.
 *
 * Sizes are fractions of the picture's shorter side, so the photo keeps its
 * place and the frame grows outward. Preview and export draw it the same way
 * (renderer compositor).
 */
import type { Id, PhotoFrame, PhotoFrameStyle, Project } from '../model/types'
import { getTrack } from '../model/queries'

export const PHOTO_FRAME_STYLES: readonly { id: PhotoFrameStyle; label: string; color: string }[] = [
  { id: 'instant', label: 'Instant print', color: '#f6f3ec' },
  { id: 'film', label: 'Film strip', color: '#121212' },
  { id: 'gallery', label: 'Gallery', color: '#3a2c20' },
  { id: 'card', label: 'Card', color: '#ffffff' }
]

/** Border widths (fractions of the picture's shorter side) on each side. */
export function photoFrameInsets(style: PhotoFrameStyle): { left: number; top: number; right: number; bottom: number } {
  switch (style) {
    case 'instant':
      return { left: 0.06, top: 0.06, right: 0.06, bottom: 0.24 }
    case 'film':
      return { left: 0.03, top: 0.16, right: 0.03, bottom: 0.16 }
    case 'gallery':
      return { left: 0.1, top: 0.1, right: 0.1, bottom: 0.1 }
    case 'card':
      return { left: 0.05, top: 0.05, right: 0.05, bottom: 0.05 }
  }
}

export function isPhotoFrame(f: unknown): f is PhotoFrame {
  const x = f as PhotoFrame
  return !!x && PHOTO_FRAME_STYLES.some((s) => s.id === x.style) && typeof x.color === 'string' && /^#[0-9a-f]{6}$/i.test(x.color)
}

/** Set (or remove with null) the frame on video/photo clips. Returns how many changed. */
export function setPhotoFrame(p: Project, ids: readonly Id[], frame: PhotoFrame | null): number {
  if (frame && !isPhotoFrame(frame)) throw new Error('Unknown frame')
  let n = 0
  for (const id of ids) {
    const c = p.clips[id]
    if (!c || (c.type !== 'image' && c.type !== 'video')) continue
    if (getTrack(p, c.trackId)?.locked) throw new Error('Track is locked')
    if (frame) c.visual.photoFrame = { style: frame.style, color: frame.color.toLowerCase() }
    else delete c.visual.photoFrame
    n++
  }
  if (!n) throw new Error('Select a video or photo clip')
  return n
}

/** Drawing surface the painter needs (Canvas2D fits). */
export interface FrameSurface {
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  fillRect(x: number, y: number, w: number, h: number): void
  strokeRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  roundRect(x: number, y: number, w: number, h: number, r: number): void
  fill(): void
}

/** Lighten (+) or darken (−) a #rrggbb colour by `k` (−1..1). */
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16)
  const ch = (v: number) => Math.round(k >= 0 ? v + (255 - v) * k : v * (1 + k))
  const r = ch((n >> 16) & 255)
  const g = ch((n >> 8) & 255)
  const b = ch(n & 255)
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`
}

/** Paint the frame for a w×h picture centred at the origin (the caller has applied the layer transform). */
export function paintPhotoFrame(g: FrameSurface, f: PhotoFrame, w: number, h: number): void {
  const m = Math.min(Math.abs(w), Math.abs(h))
  const i = photoFrameInsets(f.style)
  const x0 = -w / 2 - i.left * m
  const y0 = -h / 2 - i.top * m
  const W = w + (i.left + i.right) * m
  const H = h + (i.top + i.bottom) * m
  g.fillStyle = f.color
  if (f.style === 'card') {
    g.beginPath()
    g.roundRect(x0, y0, W, H, 0.04 * m)
    g.fill()
    return
  }
  g.fillRect(x0, y0, W, H)
  if (f.style === 'film') {
    // Sprocket holes along both bands.
    const band = i.top * m
    const hw = band * 0.32
    const hh = band * 0.42
    const step = hw * 2.1
    g.fillStyle = shade(f.color, 0.82)
    for (let x = x0 + step * 0.4; x + hw <= x0 + W - step * 0.2; x += step) {
      for (const yc of [y0 + band / 2, y0 + H - band / 2]) {
        g.beginPath()
        g.roundRect(x, yc - hh / 2, hw, hh, hw * 0.25)
        g.fill()
      }
    }
  } else if (f.style === 'gallery') {
    // Bevel: a lighter outer edge and a light mat line around the picture.
    g.lineWidth = 0.02 * m
    g.strokeStyle = shade(f.color, 0.25)
    g.strokeRect(x0 + 0.01 * m, y0 + 0.01 * m, W - 0.02 * m, H - 0.02 * m)
    g.lineWidth = 0.014 * m
    g.strokeStyle = shade(f.color, 0.85)
    g.strokeRect(-w / 2 - 0.018 * m, -h / 2 - 0.018 * m, w + 0.036 * m, h + 0.036 * m)
  }
}
