/** Timeline geometry: time <-> pixels, ruler ticks, track heights. Pure helpers. */
import { US_PER_SECOND, type Micros } from '@core/model/time'
import type { TrackKind } from '@core/model/types'

export const HEADER_W = 196
export const RULER_H = 28
export const TRACK_H: Record<TrackKind, number> = { video: 64, text: 40, audio: 52 }
export const SNAP_PX = 8
/** Chromium can't lay out elements much wider than ~33M px; stay well below. */
export const MAX_CONTENT_PX = 16_000_000

export function toX(t: Micros, pps: number): number {
  return (t / US_PER_SECOND) * pps
}
export function toT(x: number, pps: number): Micros {
  return Math.round((x / pps) * US_PER_SECOND)
}

/** Pick a "nice" ruler tick interval (seconds) for the zoom level, down to single frames. */
export function tickStep(pps: number, fps = 30): { major: number; minor: number } {
  const frame = 1 / fps
  const candidates = [frame, 2 * frame, 5 * frame, 10 * frame, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
  const major = candidates.find((s) => s * pps >= 80) ?? 3600
  const minor = major < 0.5 ? frame * Math.max(1, Math.round(major / frame / 5)) : major / (major >= 60 ? 6 : 5)
  return { major, minor: Math.max(minor, frame) }
}

/** Ruler label: m:ss or h:mm:ss; at frame zoom, ticks between whole seconds read as frame numbers ("15f"). */
export function formatRuler(seconds: number, fps: number, withFrames: boolean): string {
  const total = Math.round(seconds * fps)
  const f = total % Math.round(fps)
  const whole = Math.floor(total / Math.round(fps))
  const s = whole % 60
  const m = Math.floor(whole / 60) % 60
  const h = Math.floor(whole / 3600)
  const base = h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
  return withFrames && f !== 0 ? `${f}f` : base
}

/**
 * Ticks in the visible pixel window [x0, x1] only, so an hour-long timeline at
 * frame zoom doesn't create hundreds of thousands of DOM nodes.
 */
export function visibleTicks(pps: number, fps: number, x0: number, x1: number): { x: number; label?: string }[] {
  const { major, minor } = tickStep(pps, fps)
  const withFrames = major < 1
  const out: { x: number; label?: string }[] = []
  const first = Math.max(0, Math.floor(x0 / pps / minor))
  const last = Math.ceil(x1 / pps / minor)
  for (let i = first; i <= last; i++) {
    const s = i * minor
    const isMajor = Math.abs(s / major - Math.round(s / major)) < 1e-6
    out.push({ x: s * pps, label: isMajor ? formatRuler(s, fps, withFrames) : undefined })
  }
  return out
}

/** Zoom that makes `duration` fill `widthPx` (with a little room at the end). */
export function fitZoom(duration: Micros, widthPx: number): number {
  if (duration <= 0 || widthPx <= 0) return 60
  return (widthPx * 0.95) / (duration / US_PER_SECOND)
}

/** Largest zoom for which the content (duration + room) stays under MAX_CONTENT_PX. */
export function maxZoomFor(duration: Micros): number {
  return MAX_CONTENT_PX / Math.max(60, duration / US_PER_SECOND + 30)
}
