/**
 * Blur region: hide part of the picture (a scoreboard, a face, a licence plate)
 * in one step.
 *
 * A blur region is an adjustment clip (core/timeline/adjustment.ts) flagged
 * `blurRegion`, with one Blur or Pixelate effect and a mask that limits it to
 * the region. It therefore renders through the same compositor path as every
 * adjustment layer, in preview and export alike, and it reuses the mask tools
 * (any shape, feather, keyframes) and motion tracking (the mask follows the
 * tracked point, see core/tracking/attach.ts `target: 'mask'`).
 *
 * Coordinates: an adjustment layer's box is the whole canvas, so the mask's
 * center/size are fractions of the canvas.
 */
import { createEffect } from '../effects/catalog'
import { clamp, type Micros } from '../model/time'
import { DEFAULT_TEXT_DURATION } from '../model/factories'
import { clipEnd } from '../model/queries'
import type { AdjustmentClip, BlurRegionStyle, Clip, Effect, EffectType, Id, Project } from '../model/types'
import { addAdjustmentLayer, contentEnd } from './adjustment'
import { TimelineError } from './operations'

export const BLUR_REGION_STYLES: { id: BlurRegionStyle; label: string }[] = [
  { id: 'blur', label: 'Blur' },
  { id: 'pixelate', label: 'Pixelate' }
]

const EFFECT_OF: Record<BlurRegionStyle, EffectType> = { blur: 'gaussian-blur', pixelate: 'pixelate' }
/** The effect param that sets the strength of each style. */
export const STRENGTH_PARAM: Record<BlurRegionStyle, string> = { blur: 'radius', pixelate: 'size' }
/** Strong enough to make small text unreadable at 1080p. */
const DEFAULT_STRENGTH: Record<BlurRegionStyle, number> = { blur: 0.03, pixelate: 0.025 }

/** Region in canvas fractions (center + size). */
export interface RegionRect {
  centerX: number
  centerY: number
  width: number
  height: number
}

export const DEFAULT_REGION: RegionRect = { centerX: 0.5, centerY: 0.5, width: 0.3, height: 0.2 }
/** Smallest region side (fraction of the canvas). */
export const MIN_REGION = 0.01

export function isBlurRegion(c: Clip | undefined | null): c is AdjustmentClip {
  return !!c && c.type === 'adjustment' && !!c.blurRegion
}

/** The Blur/Pixelate effect that does a region's work. */
export function regionEffect(c: AdjustmentClip): Effect | undefined {
  const style = c.blurRegion?.style ?? 'blur'
  return c.visual.effects.find((e) => e.type === EFFECT_OF[style])
}

/**
 * Span a new blur region covers: the selected visual clips' span, else the
 * whole video (a burned-in scoreboard is usually there throughout), else
 * DEFAULT_TEXT_DURATION from the playhead on an empty timeline.
 */
export function blurRegionSpan(p: Project, selection: readonly Id[], playhead: Micros): { start: Micros; duration: Micros } {
  const sel = selection.map((id) => p.clips[id]).filter((c) => c && c.type !== 'audio' && !isBlurRegion(c))
  if (sel.length) {
    const start = Math.min(...sel.map((c) => c.start))
    return { start, duration: Math.max(...sel.map((c) => clipEnd(c))) - start }
  }
  const end = contentEnd(p)
  if (end > 0) return { start: 0, duration: end }
  return { start: Math.max(0, playhead), duration: DEFAULT_TEXT_DURATION }
}

/** Clamp a region so it keeps a minimum size and its center stays on the canvas. */
export function clampRegion(r: RegionRect): RegionRect {
  return {
    centerX: clamp(r.centerX, 0, 1),
    centerY: clamp(r.centerY, 0, 1),
    width: clamp(Math.abs(r.width), MIN_REGION, 2),
    height: clamp(Math.abs(r.height), MIN_REGION, 2)
  }
}

/** Region from two corner points (canvas fractions), e.g. a drag on the preview. */
export function regionFromCorners(x0: number, y0: number, x1: number, y1: number): RegionRect {
  const a = { x: clamp(Math.min(x0, x1), 0, 1), y: clamp(Math.min(y0, y1), 0, 1) }
  const b = { x: clamp(Math.max(x0, x1), 0, 1), y: clamp(Math.max(y0, y1), 0, 1) }
  return clampRegion({ centerX: (a.x + b.x) / 2, centerY: (a.y + b.y) / 2, width: b.x - a.x, height: b.y - a.y })
}

export interface AddBlurRegionOptions {
  start: Micros
  duration: Micros
  style?: BlurRegionStyle
  region?: RegionRect
  /** 'rectangle' (default) or 'ellipse'; any mask shape can be picked later. */
  shape?: 'rectangle' | 'ellipse'
}

/** Add a blur region over [start, start+duration). Returns its clip id. */
export function addBlurRegion(p: Project, o: AddBlurRegionOptions): Id {
  if (!(o.duration > 0)) throw new TimelineError('Nothing to blur yet: add a clip first')
  const id = addAdjustmentLayer(p, o.start, o.duration)
  const c = p.clips[id] as AdjustmentClip
  const style = o.style ?? 'blur'
  const r = clampRegion(o.region ?? DEFAULT_REGION)
  const n = Object.values(p.clips).filter(isBlurRegion).length
  c.name = `Blur region${n ? ` ${n + 1}` : ''}`
  c.blurRegion = { style }
  // A track made just for this region says what it holds.
  const track = p.tracks.find((t) => t.id === c.trackId)
  if (track && Object.values(p.clips).every((o) => o.trackId !== track.id || o.id === id)) track.name = `Blur ${p.tracks.filter((t) => t.adjustment).length}`
  const fx = createEffect(EFFECT_OF[style])
  fx.params[STRENGTH_PARAM[style]] = DEFAULT_STRENGTH[style]
  c.visual.effects = [fx]
  Object.assign(c.visual.mask, {
    shape: o.shape ?? 'rectangle',
    centerX: r.centerX,
    centerY: r.centerY,
    width: r.width,
    height: r.height,
    rotation: 0,
    feather: 0.01,
    roundness: 0,
    invert: false,
    expansion: 0
  })
  return id
}

/**
 * Switch a region between Blur and Pixelate. The new effect gets the default
 * strength for its style; keyframes of the old strength are dropped.
 */
export function setBlurRegionStyle(p: Project, clipId: Id, style: BlurRegionStyle): void {
  const c = p.clips[clipId]
  if (!isBlurRegion(c)) throw new TimelineError('Select a blur region')
  if (c.blurRegion!.style === style && regionEffect(c)) return
  const old = regionEffect(c)
  if (old) for (const k of Object.keys(c.keyframes)) if (k.startsWith(`visual.effects.${old.id}.`)) delete c.keyframes[k]
  const fx = createEffect(EFFECT_OF[style])
  fx.params[STRENGTH_PARAM[style]] = DEFAULT_STRENGTH[style]
  c.visual.effects = [...c.visual.effects.filter((e) => e !== old), fx]
  c.blurRegion = { style }
}

/** Path of the region's strength (keyframable), or null if its effect was removed. */
export function strengthPath(c: AdjustmentClip): string | null {
  const fx = regionEffect(c)
  return fx ? `visual.effects.${fx.id}.${STRENGTH_PARAM[c.blurRegion?.style ?? 'blur']}` : null
}
