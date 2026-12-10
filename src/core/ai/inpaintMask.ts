/**
 * Object-removal brush masks (PH-011 / AI-030): strokes painted over the
 * picture in the Remove object dialog, stored resolution-independent
 * (normalized points, radius as a fraction of the short side) and rasterized
 * at whatever size the AI job works at.
 */
import type { InpaintStroke } from '../../shared/ai'

export const MAX_INPAINT_STROKES = 400
export const MAX_INPAINT_POINTS = 40_000
export const MIN_BRUSH = 0.002
export const MAX_BRUSH = 0.25

/** Clean strokes from an untrusted source; throws on anything malformed. Empty result = nothing to remove. */
export function sanitizeStrokes(raw: unknown): InpaintStroke[] {
  if (!Array.isArray(raw) || raw.length > MAX_INPAINT_STROKES) throw new Error('Invalid brush strokes')
  let total = 0
  const out: InpaintStroke[] = []
  for (const s of raw as InpaintStroke[]) {
    if (!s || typeof s.r !== 'number' || !Number.isFinite(s.r) || !Array.isArray(s.pts) || s.pts.length < 2 || s.pts.length % 2) throw new Error('Invalid brush stroke')
    total += s.pts.length / 2
    if (total > MAX_INPAINT_POINTS) throw new Error('Too many brush points')
    if (!s.pts.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= -0.5 && v <= 1.5)) throw new Error('Invalid brush point')
    out.push({ r: Math.min(MAX_BRUSH, Math.max(MIN_BRUSH, s.r)), pts: s.pts.map((v) => Math.round(v * 1e5) / 1e5) })
  }
  return out
}

/** 255 inside any stroke (capsules along each segment), 0 elsewhere, at w × h. */
export function rasterizeStrokes(strokes: readonly InpaintStroke[], w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h)
  const short = Math.min(w, h)
  for (const s of strokes) {
    const r = Math.max(0.5, s.r * short)
    const r2 = r * r
    const n = s.pts.length / 2
    for (let k = 0; k < n; k++) {
      const ax = s.pts[2 * k] * w
      const ay = s.pts[2 * k + 1] * h
      const bx = k + 1 < n ? s.pts[2 * k + 2] * w : ax
      const by = k + 1 < n ? s.pts[2 * k + 3] * h : ay
      if (n > 1 && k + 1 >= n) break
      const dx = bx - ax
      const dy = by - ay
      const len2 = dx * dx + dy * dy
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r))
      const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r))
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r))
      const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + r))
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5
          const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
          const ex = px - (ax + t * dx)
          const ey = py - (ay + t * dy)
          if (ex * ex + ey * ey <= r2) mask[y * w + x] = 255
        }
      }
    }
  }
  return mask
}

/** Bounding box of the non-zero mask pixels, or null when the mask is empty. */
export function maskBounds(mask: Uint8Array, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x]) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}
