/**
 * Per-clip canvas background (VE-022, VE-023): what fills the canvas around a
 * picture that doesn't cover it, while that clip is the bottom-most picture.
 * Resolved per frame by `frameBackground` (resolve.ts), so preview and export match.
 */
import { getTrack } from '../model/queries'
import type { BackgroundPatternId, CanvasBackground, ClipCanvasBackground, Id, Project } from '../model/types'

/** Swatches offered next to the colour picker (original palette). */
export const CANVAS_SWATCHES: readonly string[] = ['#000000', '#ffffff', '#1f2430', '#5b6475', '#d8cfc4', '#f2c14e', '#e76f51', '#c0392b', '#2a9d8f', '#3a86ff', '#6c4ab6', '#ff8fab']

/** Blur strength presets (light → heavy). */
export const CANVAS_BLUR_PRESETS: readonly number[] = [0.15, 0.35, 0.6, 1]

/** Generated background patterns (VE-024), in picker order, with their labels. */
export const BACKGROUND_PATTERNS: readonly { id: BackgroundPatternId; label: string }[] = [
  { id: 'stripes', label: 'Stripes' },
  { id: 'diagonal', label: 'Diagonal' },
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
  { id: 'checks', label: 'Checks' },
  { id: 'linear-gradient', label: 'Gradient' },
  { id: 'radial-gradient', label: 'Glow' }
]

/** A new pattern background seeded with two palette colours. */
export function defaultPattern(pattern: BackgroundPatternId = 'stripes'): CanvasBackground {
  return { type: 'pattern', pattern, color: '#1f2430', color2: '#3a86ff' }
}

/** Size of one pattern cell in project px (a tenth of the canvas height). */
export function patternCell(height: number): number {
  return Math.max(4, height / 10)
}

/** Minimal 2D drawing surface the pattern painter needs (Canvas2D and OffscreenCanvas both fit). */
export interface PatternSurface {
  fillStyle: unknown
  fillRect(x: number, y: number, w: number, h: number): void
  beginPath(): void
  arc(x: number, y: number, r: number, a0: number, a1: number): void
  fill(): void
  save(): void
  restore(): void
  translate(x: number, y: number): void
  rotate(a: number): void
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop(o: number, c: string): void }
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): { addColorStop(o: number, c: string): void }
}

/** Paint a pattern background over a w×h canvas (project px; the caller sets the device scale). */
export function paintPattern(g: PatternSurface, bg: Extract<CanvasBackground, { type: 'pattern' }>, w: number, h: number): void {
  const cell = patternCell(h)
  g.fillStyle = bg.color
  g.fillRect(0, 0, w, h)
  g.fillStyle = bg.color2
  switch (bg.pattern) {
    case 'stripes':
      for (let x = 0; x < w; x += cell) g.fillRect(x + cell / 2, 0, cell / 2, h)
      break
    case 'diagonal': {
      const d = Math.hypot(w, h)
      g.save()
      g.translate(w / 2, h / 2)
      g.rotate(Math.PI / 4)
      for (let x = -d; x < d; x += cell) g.fillRect(x + cell / 2, -d, cell / 2, 2 * d)
      g.restore()
      break
    }
    case 'dots':
      for (let y = 0; y < h + cell; y += cell)
        for (let x = 0; x < w + cell; x += cell) {
          g.beginPath()
          g.arc(x + cell / 2, y + cell / 2, cell * 0.22, 0, Math.PI * 2)
          g.fill()
        }
      break
    case 'grid': {
      const t = Math.max(1, cell * 0.06)
      for (let x = 0; x < w; x += cell) g.fillRect(x, 0, t, h)
      for (let y = 0; y < h; y += cell) g.fillRect(0, y, w, t)
      break
    }
    case 'checks':
      for (let y = 0, row = 0; y < h; y += cell, row++) for (let x = (row % 2) * cell; x < w; x += 2 * cell) g.fillRect(x, y, cell, cell)
      break
    case 'linear-gradient': {
      const gr = g.createLinearGradient(0, 0, 0, h)
      gr.addColorStop(0, bg.color)
      gr.addColorStop(1, bg.color2)
      g.fillStyle = gr
      g.fillRect(0, 0, w, h)
      break
    }
    case 'radial-gradient': {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2)
      gr.addColorStop(0, bg.color2)
      gr.addColorStop(1, bg.color)
      g.fillStyle = gr
      g.fillRect(0, 0, w, h)
      break
    }
  }
}

const HEX = /^#[0-9a-f]{6}$/i

/** Clean up a project/clip background (pattern or image); throws on nonsense. Other types pass through. */
export function sanitizeBackground<T extends ClipCanvasBackground>(bg: T, p?: Project): T {
  if (bg.type === 'pattern') {
    if (!BACKGROUND_PATTERNS.some((x) => x.id === bg.pattern)) throw new Error('Unknown background pattern')
    if (!HEX.test(bg.color) || !HEX.test(bg.color2)) throw new Error('Pick colours like #1a2b3c')
    return { type: 'pattern', pattern: bg.pattern, color: bg.color.toLowerCase(), color2: bg.color2.toLowerCase() } as T
  }
  if (bg.type === 'image') {
    const m = p?.media[bg.mediaId]
    if (p && (!m || m.kind !== 'image')) throw new Error('Pick an imported photo as the background')
    return { type: 'image', mediaId: bg.mediaId } as T
  }
  return bg
}

/** Media ids used as canvas backgrounds (project and clip overrides). */
export function backgroundMediaIds(p: Project): Set<Id> {
  const out = new Set<Id>()
  if (p.settings.background.type === 'image') out.add(p.settings.background.mediaId)
  for (const c of Object.values(p.clips)) {
    const bg = (c.type === 'video' || c.type === 'image') && c.visual.canvasBackground
    if (bg && bg.type === 'image') out.add(bg.mediaId)
  }
  return out
}

/** Backgrounds showing one of `mediaIds` go back to black (the media is being removed). */
export function dropBackgroundMedia(p: Project, mediaIds: ReadonlySet<Id>): void {
  const bg = p.settings.background
  if (bg.type === 'image' && mediaIds.has(bg.mediaId)) p.settings.background = { type: 'color', color: '#000000' }
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'video' && c.type !== 'image') continue
    const own = c.visual.canvasBackground
    if (own && own.type === 'image' && mediaIds.has(own.mediaId)) delete c.visual.canvasBackground
  }
}

/** Set the project's canvas background (validated). */
export function setProjectBackground(p: Project, bg: CanvasBackground): void {
  p.settings.background = { ...sanitizeBackground(bg, p) }
}

/** Clean up a user/IPC value; null = follow the project. Throws on nonsense. */
export function sanitizeClipBackground(bg: ClipCanvasBackground | null): ClipCanvasBackground | null {
  if (!bg) return null
  if (bg.type === 'none') return { type: 'none' }
  if (bg.type === 'transparent') return { type: 'transparent' }
  if (bg.type === 'blur') {
    if (!Number.isFinite(bg.amount)) throw new Error('Blur amount must be a number')
    return { type: 'blur', amount: Math.min(1, Math.max(0.05, bg.amount)) }
  }
  if (bg.type === 'color' && /^#[0-9a-f]{6}$/i.test(bg.color)) return { type: 'color', color: bg.color.toLowerCase() }
  if (bg.type === 'pattern' || bg.type === 'image') return sanitizeBackground(bg)
  throw new Error('Pick a colour like #1a2b3c')
}

/** Set (or clear with null) the canvas background of video/photo clips. Returns how many changed. */
export function setClipCanvasBackground(p: Project, ids: readonly Id[], bg: ClipCanvasBackground | null): number {
  const value = sanitizeClipBackground(bg)
  if (value) sanitizeBackground(value, p)
  let n = 0
  for (const id of ids) {
    const c = p.clips[id]
    if (!c || (c.type !== 'video' && c.type !== 'image')) continue
    if (getTrack(p, c.trackId)?.locked) throw new Error('Track is locked')
    if (value) c.visual.canvasBackground = { ...value }
    else delete c.visual.canvasBackground
    n++
  }
  if (!n) throw new Error('Select a video or photo clip')
  return n
}

/**
 * "Apply to all": make this the project background and drop every clip's own
 * override, so all clips (and clips added later) use it.
 */
export function applyCanvasBackgroundToAll(p: Project, bg: ClipCanvasBackground): void {
  const value = sanitizeClipBackground(bg)!
  sanitizeBackground(value, p)
  const project: CanvasBackground = value.type === 'none' ? { type: 'color', color: '#000000' } : value
  p.settings.background = { ...project }
  for (const c of Object.values(p.clips)) if ((c.type === 'video' || c.type === 'image') && c.visual.canvasBackground !== undefined) delete c.visual.canvasBackground
}
