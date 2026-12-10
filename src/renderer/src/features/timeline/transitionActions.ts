/**
 * User actions on transitions that are already on the timeline (shared by the
 * timeline badges, the Delete command, the properties section and the
 * transitions library).
 */
import { applyTransitionToAll, removeTransition } from '@core/timeline/transitions'
import { mainTrack } from '@core/timeline/rippleInsert'
import { transitionName } from '@core/effects/transitions'
import type { Id, Transition, TransitionType } from '@core/model/types'
import type { Micros } from '@core/model/time'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

export function removeTransitionById(id: Id): boolean {
  const st = editorStore.getState()
  const tr = st.project.transitions[id]
  if (!tr) return false
  const r = st.apply(`Remove ${transitionName(tr.type)}`, (p) => removeTransition(p, id))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  if (editorStore.getState().selection.transitionId === id) editorStore.getState().selectTransition(null)
  return true
}

export function removeSelectedTransition(): void {
  const id = editorStore.getState().selection.transitionId
  if (id) removeTransitionById(id)
}

/** Put `type` on every cut of `trackId` as one undo step. */
export function applyToAllCuts(trackId: Id, type: TransitionType, duration: Micros, options?: Pick<Transition, 'params' | 'easing'>): boolean {
  const st = editorStore.getState()
  const r = st.apply(`${transitionName(type)} on all cuts`, (p) => {
    const ids = applyTransitionToAll(p, trackId, type, duration)
    // TR-016 / TR-017: the options and easing go along.
    for (const id of ids) {
      const t = p.transitions[id]
      if (!t) continue
      if (options?.params) t.params = { ...options.params }
      if (options?.easing) t.easing = options.easing
    }
    return ids
  })
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  toast(`${transitionName(type)} on ${r.value.length} cut${r.value.length === 1 ? '' : 's'}`, 'success')
  return true
}

/** The selected transition's style and duration on every cut of its track. */
export function applySelectedTransitionToAll(): void {
  const st = editorStore.getState()
  const tr = st.selection.transitionId ? st.project.transitions[st.selection.transitionId] : undefined
  if (!tr) return toast('Select a transition on the timeline first')
  applyToAllCuts(tr.trackId, tr.type, tr.duration, tr)
}

/**
 * The track a library "Apply to all cuts" goes to: the selected transition's
 * or clip's track, else the main video track.
 */
export function libraryTargetTrack(): Id | null {
  const st = editorStore.getState()
  const p = st.project
  const tr = st.selection.transitionId ? p.transitions[st.selection.transitionId] : undefined
  if (tr) return tr.trackId
  const clip = st.selection.clipIds.map((id) => p.clips[id]).find((c) => c && c.type !== 'audio')
  if (clip) return clip.trackId
  return mainTrack(p)?.id ?? null
}
