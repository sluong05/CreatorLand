/** Timeline lane heights (AU-043): defaults per track kind and the user-resizable range. */
import type { Track, TrackKind } from './types'

export const DEFAULT_TRACK_HEIGHT: Record<TrackKind, number> = { video: 64, text: 40, audio: 52 }
export const TRACK_HEIGHT_MIN = 28
export const TRACK_HEIGHT_MAX = 240

/** Lane height (px) of a track: its own size when resized, else the default for its kind. */
export function trackHeight(t: Pick<Track, 'kind' | 'height'>): number {
  const h = t.height
  return typeof h === 'number' && Number.isFinite(h) ? Math.round(Math.max(TRACK_HEIGHT_MIN, Math.min(TRACK_HEIGHT_MAX, h))) : DEFAULT_TRACK_HEIGHT[t.kind]
}

/** Clamp a requested height; returns undefined when it equals the default (field removed). */
export function clampTrackHeight(kind: TrackKind, h: number): number | undefined {
  const v = Math.round(Math.max(TRACK_HEIGHT_MIN, Math.min(TRACK_HEIGHT_MAX, h)))
  return v === DEFAULT_TRACK_HEIGHT[kind] ? undefined : v
}
