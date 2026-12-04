/** UI-side helpers that apply library items to the current selection. */
import { addEffect, applyTransitionNear, setFilter } from '@core/effects/operations'
import { effectDef } from '@core/effects/catalog'
import { transitionName } from '@core/effects/transitions'
import type { EffectType, TransitionType } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

/** Selected clips that can take effects (not audio). */
export function selectedVisualClipIds(): string[] {
  const st = editorStore.getState()
  return st.selection.clipIds.filter((id) => {
    const c = st.project.clips[id]
    return c && c.type !== 'audio'
  })
}

function needSelection(what: string): string[] | null {
  const ids = selectedVisualClipIds()
  if (!ids.length) {
    toast(`Select a video, photo, sticker or text clip to add ${what}`, 'error')
    return null
  }
  return ids
}

export function addEffectToSelection(type: EffectType): void {
  const ids = needSelection('an effect')
  if (!ids) return
  const name = effectDef(type)?.name ?? type
  const r = editorStore.getState().apply(`Add ${name}`, (p) => {
    for (const id of ids) addEffect(p, id, type)
  })
  if (!r.ok) toast(r.error, 'error')
  else toast(`${name} added`, 'success')
}

export function setFilterOnSelection(presetId: string | null, name: string, intensity = 0.8): void {
  const ids = needSelection('a filter')
  if (!ids) return
  const r = editorStore.getState().apply(presetId ? `Filter: ${name}` : 'Remove filter', (p) => {
    for (const id of ids) {
      const c = p.clips[id]
      const keep = c && c.type !== 'audio' && c.visual.filter ? c.visual.filter.intensity : intensity
      setFilter(p, id, presetId, keep)
    }
  })
  if (!r.ok) toast(r.error, 'error')
}

export function applyTransitionHere(type: TransitionType, duration: number): void {
  const st = editorStore.getState()
  const sel = st.selection.clipIds.find((id) => st.project.clips[id] && st.project.clips[id].type !== 'audio') ?? null
  const r = st.apply(`Transition: ${transitionName(type)}`, (p) => applyTransitionNear(p, st.playhead, type, duration, sel))
  if (!r.ok) toast(r.error, 'error')
  else toast(`${transitionName(type)} added at the cut`, 'success')
}
