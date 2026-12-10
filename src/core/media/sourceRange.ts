/**
 * Source In/Out (MI-009): mark part of a video or audio file in the media
 * preview, then every clip made from it (add, drag, insert) uses only that
 * part. Stored on the asset (`MediaAsset.sourceRange`), so it is undoable and
 * saved with the project.
 */
import type { Micros } from '../model/time'
import type { AudioClip, ImageClip, MediaAsset, Project, VideoClip } from '../model/types'

/** Shortest marked range (one frame at 30 fps is ~33 ms; keep at least 40 ms). */
export const MIN_SOURCE_RANGE: Micros = 40_000

/** The usable range of an asset (clamped into the file), or null = whole file. */
export function effectiveSourceRange(m: Pick<MediaAsset, 'kind' | 'duration' | 'sourceRange'>): { in: Micros; out: Micros } | null {
  const r = m.sourceRange
  if (!r || m.kind === 'image' || !(m.duration > 0)) return null
  const a = Math.max(0, Math.min(m.duration, Math.round(r.in)))
  const b = Math.max(0, Math.min(m.duration, Math.round(r.out)))
  if (!(b - a >= MIN_SOURCE_RANGE)) return null
  if (a === 0 && b === m.duration) return null
  return { in: a, out: b }
}

/** Limit a freshly created clip (speed 1, sourceIn 0) to the asset's marked range. */
export function applySourceRange<T extends VideoClip | ImageClip | AudioClip>(clip: T, media: MediaAsset): T {
  const r = effectiveSourceRange(media)
  if (!r || clip.type === 'image') return clip
  clip.sourceIn = r.in
  clip.duration = r.out - r.in
  return clip
}

/**
 * Set In and/or Out of an asset (µs in the file). Passing `in` past the
 * current Out (or `out` before In) moves the other mark so the range stays valid.
 * `null` clears both. For editorStore.apply recipes.
 */
export function setSourceRange(p: Project, mediaId: string, patch: { in?: Micros; out?: Micros } | null): void {
  const m = p.media[mediaId]
  if (!m) throw new Error('Media not found')
  if (m.kind === 'image') throw new Error('Photos have no In/Out')
  if (patch === null) {
    m.sourceRange = null
    return
  }
  const cur = m.sourceRange ?? { in: 0, out: m.duration }
  let a = patch.in ?? cur.in
  let b = patch.out ?? cur.out
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('In/Out must be times')
  a = Math.max(0, Math.min(m.duration - MIN_SOURCE_RANGE, Math.round(a)))
  b = Math.max(MIN_SOURCE_RANGE, Math.min(m.duration, Math.round(b)))
  if (b - a < MIN_SOURCE_RANGE) {
    if (patch.in !== undefined) b = Math.min(m.duration, a + MIN_SOURCE_RANGE)
    else a = Math.max(0, b - MIN_SOURCE_RANGE)
  }
  m.sourceRange = a === 0 && b === m.duration ? null : { in: a, out: b }
}
