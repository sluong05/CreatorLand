/**
 * Colour mattes (MI-028): a full-canvas solid colour clip, as in a library's
 * "Basics". It is a rectangle shape with stretch fit at scale 1, so it covers
 * the whole canvas at any aspect ratio or resolution (spatial values are
 * canvas fractions). It goes below the footage: on the lowest visual track
 * that is free there, else on a new video track under the others.
 */
import type { Micros } from '../model/time'
import type { Id, Project } from '../model/types'
import { createShapeClip, defaultImageDuration } from '../model/factories'
import { isRangeFree, isVisualTrackKind } from '../model/queries'
import { TimelineError, addClip, addTrack } from '../timeline/operations'

/** Swatches the library offers (data, not UI colours). */
export const MATTE_SWATCHES = ['#000000', '#ffffff', '#808080', '#1f3a93', '#c0392b', '#27ae60', '#f1c40f', '#00b140'] as const

export function isFullCanvasMatte(c: { type: string; visual?: { transform: { x: number; y: number; scaleX: number; scaleY: number; rotation: number } }; shape?: { kind: string } }): boolean {
  const t = c.visual?.transform
  return c.type === 'shape' && c.shape?.kind === 'rectangle' && !!t && t.x === 0.5 && t.y === 0.5 && t.scaleX === 1 && t.scaleY === 1 && t.rotation === 0
}

export function addColorMatte(p: Project, at: Micros, color: string, duration: Micros = defaultImageDuration()): Id {
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new TimelineError('Pick a colour for the matte')
  const start = Math.max(0, Math.round(at))
  const d = Math.max(100_000, Math.round(Number.isFinite(duration) ? duration : defaultImageDuration()))
  const clip = createShapeClip({ trackId: '', start }, 'rectangle', d)
  clip.name = 'Colour matte'
  clip.shape.fill = color.toLowerCase()
  clip.visual.transform.scaleX = 1
  clip.visual.transform.scaleY = 1
  const visual = p.tracks.filter((t) => isVisualTrackKind(t.kind) && !t.locked)
  const free = [...visual].reverse().find((t) => isRangeFree(p, t.id, start, d))
  const lastVisual = p.tracks.reduce((i, t, k) => (isVisualTrackKind(t.kind) ? k : i), -1)
  const track = free ?? addTrack(p, 'video', lastVisual + 1, 'Background')
  return addClip(p, { ...clip, trackId: track.id }).id
}
