/**
 * Timeline toolbar quick actions on the selected clips (TL-024, VE-011,
 * VE-014): mirror, rotate by 90°, and crop to an aspect-ratio preset. Each
 * mutates a project draft (run inside `editorStore.apply`, one undo step).
 */
import { getTrack } from '../model/queries'
import type { Clip, Id, Project, VisualClip } from '../model/types'
import { TimelineError } from '../timeline/operations'
import { cropForAspect } from './canvasEdit'

/** Crop presets offered by the toolbar (width / height). `null` = no crop (original). */
export const CROP_RATIOS: { label: string; aspect: number | null }[] = [
  { label: 'Original (no crop)', aspect: null },
  { label: '16:9', aspect: 16 / 9 },
  { label: '9:16', aspect: 9 / 16 },
  { label: '1:1', aspect: 1 },
  { label: '4:3', aspect: 4 / 3 },
  { label: '3:4', aspect: 3 / 4 },
  { label: '4:5', aspect: 4 / 5 },
  { label: '2:1', aspect: 2 },
  { label: '2.35:1', aspect: 2.35 }
]

const CROP_SIDES = ['left', 'top', 'right', 'bottom'] as const

function editable(p: Project, ids: readonly Id[], ok: (c: Clip) => boolean, what: string): Clip[] {
  const out = ids.map((id) => p.clips[id]).filter((c): c is Clip => !!c && ok(c))
  if (!out.length) throw new TimelineError(`Select ${what}`)
  const locked = out.find((c) => getTrack(p, c.trackId)?.locked)
  if (locked) throw new TimelineError('Track is locked')
  return out
}

const isFlippable = (c: Clip): c is VisualClip => 'visual' in c && c.type !== 'adjustment'

/** Mirror (flip horizontally). If every target is already mirrored, un-mirror them. Returns the new state. */
export function mirrorClips(p: Project, ids: readonly Id[]): boolean {
  const clips = editable(p, ids, isFlippable, 'a video, photo, text or sticker clip to mirror') as VisualClip[]
  const on = !clips.every((c) => c.visual.transform.flipH)
  for (const c of clips) c.visual.transform.flipH = on
  return on
}

/** Normalise an angle to (-180, 180]. */
export function normalizeAngle(deg: number): number {
  let r = deg % 360
  if (r > 180) r -= 360
  if (r <= -180) r += 360
  return Math.round(r * 100) / 100
}

/** Rotate by `deg` (e.g. 90). An animated rotation turns as a whole (every key shifts by `deg`). */
export function rotateClips(p: Project, ids: readonly Id[], deg: number): void {
  if (!Number.isFinite(deg)) throw new TimelineError('Invalid angle')
  const clips = editable(p, ids, isFlippable, 'a video, photo, text or sticker clip to rotate') as VisualClip[]
  for (const c of clips) {
    const keys = c.keyframes['visual.transform.rotation']
    // Keyframed: keep the motion's shape (no normalising, which could flip a spin).
    if (keys?.length) for (const k of keys) k.value = Math.round((k.value + deg) * 100) / 100
    c.visual.transform.rotation = normalizeAngle(c.visual.transform.rotation + deg)
  }
}

/** Intrinsic (display-oriented) size of a video/photo clip's media. */
export function mediaSize(p: Project, c: Clip): { w: number; h: number } | null {
  if (c.type !== 'video' && c.type !== 'image') return null
  const m = p.media[c.mediaId]
  if (!m?.width || !m.height) return null
  return m.rotation === 90 || m.rotation === 270 ? { w: m.height, h: m.width } : { w: m.width, h: m.height }
}

/** Crop video/photo clips to a centred `aspect` (null = remove the crop). Crop keyframes are replaced. */
export function cropClipsToAspect(p: Project, ids: readonly Id[], aspect: number | null): number {
  if (aspect !== null && !(aspect > 0 && Number.isFinite(aspect))) throw new TimelineError('Invalid aspect ratio')
  const clips = editable(p, ids, (c) => c.type === 'video' || c.type === 'image', 'a video or photo clip to crop') as VisualClip[]
  let n = 0
  for (const c of clips) {
    const size = mediaSize(p, c)
    if (!size && aspect !== null) continue
    const crop = aspect === null || !size ? { left: 0, top: 0, right: 0, bottom: 0 } : cropForAspect(size.w, size.h, aspect)
    for (const s of CROP_SIDES) {
      delete c.keyframes[`visual.crop.${s}`]
      c.visual.crop[s] = crop[s]
    }
    n++
  }
  if (!n) throw new TimelineError('The media size is not known yet; try again once it has loaded')
  return n
}
