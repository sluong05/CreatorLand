/**
 * Background removal on a clip (MK-012), non-destructive: the clip keeps its
 * original media and `visual.cutout` points at a generated transparent render
 * (resolve.ts decodes it where it covers the source). These helpers choose the
 * source span to render and tell whether the clip's current trim is covered.
 */
import type { Micros } from '../model/time'
import type { ClipCutout, MediaAsset } from '../model/types'

/** The clip fields these helpers read. */
export interface CutoutClip {
  type: string
  duration: Micros
  sourceIn?: Micros
  speed?: number
  freezeFrame?: boolean
}

/** Videos up to this long are cut out whole, so any later trim stays covered. */
export const CUTOUT_WHOLE_MAX: Micros = 180_000_000
/** Longer videos: the clip's span plus this much footage on each side (trim handles). */
export const CUTOUT_HANDLE: Micros = 10_000_000

/** Source range [lo, hi] a video clip plays (µs), speed and speed curves included. */
export function clipSourceRange(clip: CutoutClip, media: Pick<MediaAsset, 'duration'>): [Micros, Micros] {
  const max = Math.max(0, media.duration)
  const lo = Math.max(0, Math.min(max, clip.sourceIn ?? 0))
  if (clip.freezeFrame) return [lo, lo]
  // A speed curve is normalised: the clip still covers duration × speed of source.
  const span = Math.max(0, clip.duration * Math.abs(clip.speed ?? 1))
  return [lo, Math.min(max, Math.round(lo + span))]
}

/** Source span to cut out for a video clip: the whole file when short, else the clip's span plus handles. */
export function cutoutSpanFor(clip: CutoutClip, media: Pick<MediaAsset, 'duration'>): { start: Micros; duration: Micros } {
  const total = Math.max(0, Math.round(media.duration))
  if (total <= CUTOUT_WHOLE_MAX) return { start: 0, duration: total }
  const [lo, hi] = clipSourceRange(clip, media)
  const start = Math.max(0, lo - CUTOUT_HANDLE)
  const end = Math.min(total, hi + CUTOUT_HANDLE)
  return { start, duration: Math.max(0, end - start) }
}

/** Whether a clip's cutout covers every source frame the clip plays now (false = re-render after extending the trim). */
export function cutoutCoversClip(cut: Pick<ClipCutout, 'startUs' | 'endUs'>, clip: CutoutClip, media: Pick<MediaAsset, 'duration' | 'fps'>): boolean {
  if (clip.type === 'image') return true
  const [lo, hi] = clipSourceRange(clip, media)
  const frame = 1e6 / (media.fps && media.fps > 0 ? media.fps : 30)
  return lo >= cut.startUs - 1 && hi <= cut.endUs + frame
}
