/** UI-side helpers that apply library items to the current selection. */
import { addEffect, applyTransitionNear, setFilter } from '@core/effects/operations'
import { effectDef } from '@core/effects/catalog'
import { transitionName } from '@core/effects/transitions'
import type { EffectType, Id, Project, TransitionType } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { clearHoverPreview, targetClipIds } from './hoverPreview'
import { markUsed } from '../../state/userLibrary'
import { addSegmentAt } from './assetDrag'
import { applyLayout } from '@core/timeline/layouts'

/** Selected clips that can take effects (not audio). */
export function selectedVisualClipIds(): string[] {
  const st = editorStore.getState()
  return st.selection.clipIds.filter((id) => {
    const c = st.project.clips[id]
    return c && c.type !== 'audio'
  })
}

function needSelection(what: string): string[] | null {
  // The selection, else the clip showing under the playhead (same clips the hover preview used).
  clearHoverPreview()
  const ids = targetClipIds()
  if (!ids.length) {
    toast(`Select a video, photo, sticker or text clip to add ${what}`, 'error')
    return null
  }
  return ids
}

/** The edits behind the library buttons, shared with the hover preview. */
export function addEffectRecipe(p: Project, ids: Id[], type: EffectType): void {
  for (const id of ids) addEffect(p, id, type)
}

export function setFilterRecipe(p: Project, ids: Id[], presetId: string | null, intensity = 0.8): void {
  for (const id of ids) {
    const c = p.clips[id]
    const keep = c && c.type !== 'audio' && c.visual.filter ? c.visual.filter.intensity : intensity
    setFilter(p, id, presetId, keep)
  }
}

export function addEffectToSelection(type: EffectType): void {
  // Nothing selected and no clip under the playhead: add the effect as its own segment (FX-004).
  if (!targetClipIds().length) {
    clearHoverPreview()
    addSegmentAt(editorStore.getState().playhead, { kind: 'effect', type })
    return
  }
  const ids = needSelection('an effect')
  if (!ids) return
  const name = effectDef(type)?.name ?? type
  const r = editorStore.getState().apply(`Add ${name}`, (p) => addEffectRecipe(p, ids, type))
  if (!r.ok) toast(r.error, 'error')
  else {
    markUsed('effect', type)
    toast(`${name} added`, 'success')
  }
}

export function setFilterOnSelection(presetId: string | null, name: string, intensity = 0.8): void {
  if (presetId && !targetClipIds().length) {
    clearHoverPreview()
    addSegmentAt(editorStore.getState().playhead, { kind: 'filter', presetId, name, intensity })
    return
  }
  const ids = needSelection('a filter')
  if (!ids) return
  const r = editorStore.getState().apply(presetId ? `Filter: ${name}` : 'Remove filter', (p) => setFilterRecipe(p, ids, presetId, intensity))
  if (!r.ok) toast(r.error, 'error')
  else markUsed('filter', presetId)
}

export function applyTransitionHere(type: TransitionType, duration: number): void {
  const st = editorStore.getState()
  const sel = st.selection.clipIds.find((id) => st.project.clips[id] && st.project.clips[id].type !== 'audio') ?? null
  const r = st.apply(`Transition: ${transitionName(type)}`, (p) => applyTransitionNear(p, st.playhead, type, duration, sel))
  if (!r.ok) toast(r.error, 'error')
  else {
    markUsed('transition', type)
    toast(`${transitionName(type)} added at the cut`, 'success')
  }
}

/** FX-012 / VE-038: arrange the selected video / photo clips into a split-screen layout. */
export function applyLayoutToSelection(layoutId: string, name: string): void {
  clearHoverPreview()
  const st = editorStore.getState()
  const ids = st.selection.clipIds.filter((id) => {
    const c = st.project.clips[id]
    return c && (c.type === 'video' || c.type === 'image')
  })
  const r = st.apply(`Split screen: ${name}`, (p) => void applyLayout(p, ids, layoutId), { linkage: false })
  if (!r.ok) toast(r.error, 'error')
  else toast(`Split screen: ${name}`, 'success')
}
