/**
 * Project canvas size: aspect presets, "Original" (the first main-track clip's
 * own size) and custom width × height. Spatial values are normalized to the
 * canvas, so changing the size keeps every layer in place relative to it.
 */
import { ASPECT_PRESETS } from '../model/factories'
import { clipsOnTrack } from '../model/queries'
import type { AspectPreset, Project } from '../model/types'
import { mainTrack } from '../timeline/rippleInsert'

export const MIN_CANVAS_SIDE = 16
export const MAX_CANVAS_SIDE = 8192

/** Presets in menu order (wide to tall). */
export const ASPECT_MENU: readonly Exclude<AspectPreset, 'custom'>[] = ['16:9', '21:9', '2.35:1', '2:1', '1.85:1', '4:3', '1:1', '4:5', '3:4', '9:16']

/** Nearest even size within the allowed range (H.264 needs even sides). NaN-safe. */
export function evenSide(v: number): number {
  const n = Number.isFinite(v) ? v : MIN_CANVAS_SIDE
  return Math.min(MAX_CANVAS_SIDE, Math.max(MIN_CANVAS_SIDE, Math.round(n / 2) * 2))
}

/** The preset whose size is exactly w × h, else 'custom'. */
export function presetForSize(w: number, h: number): AspectPreset {
  for (const k of Object.keys(ASPECT_PRESETS) as Exclude<AspectPreset, 'custom'>[]) if (ASPECT_PRESETS[k].width === w && ASPECT_PRESETS[k].height === h) return k
  return 'custom'
}

/**
 * Size of the first clip on the main track that has a picture (as displayed:
 * rotation applied), rounded to even sides; falls back to the earliest visual
 * media clip on any track. Null when there is none.
 */
export function originalCanvasSize(p: Project): { width: number; height: number } | null {
  const main = mainTrack(p)
  const fromMain = main ? clipsOnTrack(p, main.id) : []
  const others = Object.values(p.clips).sort((a, b) => a.start - b.start)
  for (const c of [...fromMain, ...others]) {
    if (c.type !== 'video' && c.type !== 'image') continue
    const m = p.media[c.mediaId]
    if (!m?.width || !m?.height) continue
    const turned = m.rotation === 90 || m.rotation === 270
    return { width: evenSide(turned ? m.height : m.width), height: evenSide(turned ? m.width : m.height) }
  }
  return null
}

/** Set the canvas size (even, 16..8192 per side); the preset follows the size. */
export function setCanvasSize(p: Project, width: number, height: number): void {
  if (!(width > 0) || !(height > 0)) throw new Error('Width and height must be positive numbers')
  const w = evenSide(width)
  const h = evenSide(height)
  p.settings.width = w
  p.settings.height = h
  p.settings.aspectPreset = presetForSize(w, h)
}

/** Apply a preset, 'original' (first clip's size) or keep size for 'custom'. */
export function applyAspect(p: Project, choice: AspectPreset | 'original'): void {
  if (choice === 'custom') {
    p.settings.aspectPreset = 'custom'
    return
  }
  if (choice === 'original') {
    const size = originalCanvasSize(p)
    if (!size) throw new Error('Add a video or photo first: Original uses the size of the first clip')
    setCanvasSize(p, size.width, size.height)
    return
  }
  const size = ASPECT_PRESETS[choice]
  if (!size) throw new Error(`Unknown aspect ratio ${choice}`)
  p.settings.width = size.width
  p.settings.height = size.height
  p.settings.aspectPreset = choice
}
