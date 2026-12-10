/**
 * Crop ratio lock (VE-011): after picking a ratio preset (timeline toolbar
 * Crop menu, or the Crop section), dragging the crop handles on the canvas
 * keeps that ratio for that clip until "Free" is picked or another clip is
 * cropped. Editor state only; the crop values themselves are in the project.
 */
import { create } from 'zustand'
import { cropClipsToAspect, CROP_RATIOS } from '@core/composition/quickActions'
import type { Id } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

export const useCropRatio = create<{ clipId: Id | null; aspect: number | null; set(clipId: Id | null, aspect: number | null): void }>()((set) => ({
  clipId: null,
  aspect: null,
  set: (clipId, aspect) => set({ clipId, aspect })
}))

/** The ratio to keep while crop-dragging `clipId`, or null for a free crop. */
export function lockedCropAspect(clipId: Id): number | null {
  const s = useCropRatio.getState()
  return s.clipId === clipId ? s.aspect : null
}

/**
 * Apply a ratio preset to clips (one undo step): a centred crop at that
 * ratio, or no crop for "Original". With one clip, the ratio stays locked
 * for on-canvas crop drags.
 */
export function applyCropRatio(ids: readonly Id[], aspect: number | null): boolean {
  const label = CROP_RATIOS.find((r) => r.aspect === aspect)?.label ?? 'ratio'
  const r = editorStore.getState().apply(aspect === null ? 'Remove crop' : `Crop ${label}`, (p) => cropClipsToAspect(p, ids, aspect))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  useCropRatio.getState().set(ids.length === 1 ? ids[0] : null, aspect)
  return true
}
