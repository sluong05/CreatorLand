/**
 * Per-clip canvas background (VE-022, VE-023): what fills the canvas around a
 * picture that doesn't cover it, while that clip is the bottom-most picture.
 * Resolved per frame by `frameBackground` (resolve.ts), so preview and export match.
 */
import { getTrack } from '../model/queries'
import type { CanvasBackground, ClipCanvasBackground, Id, Project } from '../model/types'

/** Swatches offered next to the colour picker (original palette). */
export const CANVAS_SWATCHES: readonly string[] = ['#000000', '#ffffff', '#1f2430', '#5b6475', '#d8cfc4', '#f2c14e', '#e76f51', '#c0392b', '#2a9d8f', '#3a86ff', '#6c4ab6', '#ff8fab']

/** Blur strength presets (light → heavy). */
export const CANVAS_BLUR_PRESETS: readonly number[] = [0.15, 0.35, 0.6, 1]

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
  throw new Error('Pick a colour like #1a2b3c')
}

/** Set (or clear with null) the canvas background of video/photo clips. Returns how many changed. */
export function setClipCanvasBackground(p: Project, ids: readonly Id[], bg: ClipCanvasBackground | null): number {
  const value = sanitizeClipBackground(bg)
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
  const project: CanvasBackground = value.type === 'none' ? { type: 'color', color: '#000000' } : value
  p.settings.background = { ...project }
  for (const c of Object.values(p.clips)) if ((c.type === 'video' || c.type === 'image') && c.visual.canvasBackground !== undefined) delete c.visual.canvasBackground
}
