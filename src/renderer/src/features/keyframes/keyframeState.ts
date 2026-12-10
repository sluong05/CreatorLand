/**
 * Keyframe editing glue for the renderer: the selected timeline keyframes
 * (editor-only state, not undoable) and helpers that run the core keyframe
 * operations through the store with toasts on error.
 */
import { create } from 'zustand'
import { removeKeyframes, type KeyframeRef } from '@core/timeline/keyframeOps'
import type { Micros } from '@core/model/time'
import type { Clip, Id, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

export interface KeyframeSelection {
  clipId: Id | null
  refs: KeyframeRef[]
  select(clipId: Id | null, refs: KeyframeRef[]): void
  clear(): void
}

export const useKeyframeSelection = create<KeyframeSelection>()((set) => ({
  clipId: null,
  refs: [],
  select: (clipId, refs) => set({ clipId, refs }),
  clear: () => set({ clipId: null, refs: [] })
}))

// Selecting other clips drops the keyframe selection.
editorStore.subscribe((s, prev) => {
  if (s.selection.clipIds === prev.selection.clipIds) return
  const kf = useKeyframeSelection.getState()
  if (kf.clipId && !s.selection.clipIds.includes(kf.clipId)) kf.clear()
})

// Clicking anywhere except a timeline diamond or the properties panel drops the keyframe selection,
// so Delete goes back to deleting clips.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      const el = e.target as Element | null
      if (useKeyframeSelection.getState().refs.length && !el?.closest?.('.clip__kf, .clip__kf-lane, .properties, .context-menu')) useKeyframeSelection.getState().clear()
    },
    true
  )
}

/** Run a keyframe operation as one undo step; shows errors as toasts. */
export function applyKf<R>(label: string, fn: (p: Project) => R, mergeKey?: string): R | undefined {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) {
    toast(r.error, 'error')
    return undefined
  }
  return r.value
}

/** Clip-local time of the playhead for `clip`, clamped to the clip, and whether the playhead is inside it. */
export function clipLocal(clip: Clip, playhead: Micros): { local: Micros; inside: boolean } {
  const local = playhead - clip.start
  return { local: Math.max(0, Math.min(clip.duration, local)), inside: local >= 0 && local <= clip.duration }
}

/** Delete the selected timeline keyframes. Returns false when none are selected. */
export function deleteSelectedKeyframes(): boolean {
  const { clipId, refs, clear } = useKeyframeSelection.getState()
  if (!clipId || !refs.length || !editorStore.getState().project.clips[clipId]) return false
  applyKf(refs.length > 1 ? 'Delete keyframes' : 'Delete keyframe', (p) => removeKeyframes(p, clipId, refs))
  clear()
  return true
}
