/** Timeline lane heights (AU-043): defaults per track kind and the user-resizable range. */
import type { Track, TrackKind } from './types'

export const DEFAULT_TRACK_HEIGHT: Record<TrackKind, number> = { video: 64, text: 40, audio: 52 }
export const TRACK_HEIGHT_MIN = 28
export const TRACK_HEIGHT_MAX = 240

/** Timeline density presets (TL-050): scale of the default heights (tracks resized by hand keep their size). */
export const TRACK_DENSITY_SCALE = { compact: 0.7, normal: 1, large: 1.6 } as const
let densityScale = 1

/** Set the density scale used for tracks without their own height (UI preference; 0.5..2). */
export function setTrackDensityScale(scale: number): void {
  densityScale = Number.isFinite(scale) ? Math.max(0.5, Math.min(2, scale)) : 1
}

/** Default lane height of a track kind at the current density. */
export function defaultTrackHeight(kind: TrackKind): number {
  return Math.max(TRACK_HEIGHT_MIN, Math.round(DEFAULT_TRACK_HEIGHT[kind] * densityScale))
}

/** Lane height (px) of a track: its own size when resized, else the default for its kind (at the current density). */
export function trackHeight(t: Pick<Track, 'kind' | 'height'>): number {
  const h = t.height
  return typeof h === 'number' && Number.isFinite(h) ? Math.round(Math.max(TRACK_HEIGHT_MIN, Math.min(TRACK_HEIGHT_MAX, h))) : defaultTrackHeight(t.kind)
}

/** Clamp a requested height; returns undefined when it equals the default (field removed). */
export function clampTrackHeight(kind: TrackKind, h: number): number | undefined {
  const v = Math.round(Math.max(TRACK_HEIGHT_MIN, Math.min(TRACK_HEIGHT_MAX, h)))
  return v === DEFAULT_TRACK_HEIGHT[kind] ? undefined : v
}
