/**
 * Right-click menu shared by every library card (KB-053): apply to the
 * selection, add to the timeline, apply to all, preview in the player, and
 * add to / remove from favourites (TP-010).
 */
import { isFavorite, type LibraryKind } from '@core/library/userLibrary'
import { mainTrack } from '@core/timeline/rippleInsert'
import { addAdjustmentLayer, adjustmentSpan } from '@core/timeline/adjustment'
import type { Id, Project } from '@core/model/types'
import type { MenuEntry } from '../../ui/ContextMenu'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { markUsed, toggleFavoriteItem, userLib } from '../../state/userLibrary'
import { clearHoverPreview, setHoverPreview, targetClipIds } from './hoverPreview'

export interface LibraryMenuOptions {
  kind: LibraryKind
  id: string
  name: string
  /** Apply to the selected clips (or the clip under the playhead). */
  apply?: { label?: string; run(): void }
  /** Put the item on the timeline at the playhead. */
  addToTimeline?: { label?: string; run(): void }
  applyToAll?: { label?: string; run(): void }
  /** Show the item in the player until the next click or key press. */
  preview?: { label?: string; run(): void }
  extra?: MenuEntry[]
}

export function libraryMenu(o: LibraryMenuOptions): MenuEntry[] {
  const fav = isFavorite(userLib(), o.kind, o.id)
  const items: MenuEntry[] = []
  if (o.apply) items.push({ label: o.apply.label ?? 'Apply to selected clips', onSelect: o.apply.run, testId: 'libmenu-apply' })
  if (o.addToTimeline) items.push({ label: o.addToTimeline.label ?? 'Add to timeline at playhead', onSelect: o.addToTimeline.run, testId: 'libmenu-add' })
  if (o.applyToAll) items.push({ label: o.applyToAll.label ?? 'Apply to all clips on the main track', onSelect: o.applyToAll.run, testId: 'libmenu-all' })
  if (o.preview) items.push({ label: o.preview.label ?? 'Preview in player', onSelect: o.preview.run, testId: 'libmenu-preview' })
  if (o.extra?.length) items.push(...o.extra)
  if (items.length) items.push('separator')
  items.push({ label: fav ? 'Remove from favourites' : 'Add to favourites', onSelect: () => toggleFavoriteItem(o.kind, o.id), testId: 'libmenu-fav' })
  return items
}

/** Visual clips of the main track (what "Apply to all" changes for filters and effects). */
export function mainTrackVisualClips(p: Project): Id[] {
  const main = mainTrack(p)
  if (!main || main.locked) return []
  return Object.values(p.clips)
    .filter((c) => c.trackId === main.id && (c.type === 'video' || c.type === 'image'))
    .sort((a, b) => a.start - b.start)
    .map((c) => c.id)
}

/** Run a recipe on every main-track video/photo clip in one undo step. */
export function applyToMainTrack(label: string, recipe: (p: Project, ids: Id[]) => void, used?: { kind: LibraryKind; id: string }): boolean {
  const st = editorStore.getState()
  const ids = mainTrackVisualClips(st.project)
  if (!ids.length) {
    toast('Add video or photo clips to the main track first', 'error')
    return false
  }
  const r = st.apply(label, (p) => recipe(p, ids))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  if (used) markUsed(used.kind, used.id)
  toast(`${label}: ${ids.length} clip${ids.length > 1 ? 's' : ''}`, 'success')
  return true
}

/** Add an adjustment layer at the playhead (or over the selection) carrying a recipe (effect / filter). */
export function addAsAdjustmentLayer(label: string, recipe: (p: Project, id: Id) => void, used?: { kind: LibraryKind; id: string }): void {
  const st = editorStore.getState()
  const r = st.apply(label, (p) => {
    const span = adjustmentSpan(p, st.selection.clipIds, st.playhead)
    const id = addAdjustmentLayer(p, span.start, span.duration)
    recipe(p, id)
    return id
  })
  if (!r.ok) return void toast(r.error, 'error')
  st.select([r.value])
  if (used) markUsed(used.kind, used.id)
}

let stickyKey: string | null = null
/** Show a library item in the player (no undo step) until the next click or key press. */
export function previewUntilInteraction(key: string, recipe: (p: Project, ids: Id[]) => void, animate: boolean): void {
  const ids = targetClipIds()
  if (!ids.length) return void toast('Select a clip (or put the playhead over one) to preview on it')
  stickyKey = `menu:${key}`
  setHoverPreview({ key: stickyKey, clipIds: ids, animate, recipe: (p) => recipe(p, ids) })
  const end = () => {
    if (stickyKey) clearHoverPreview(stickyKey)
    stickyKey = null
    window.removeEventListener('pointerdown', end, true)
    window.removeEventListener('keydown', end, true)
  }
  // Attach after the menu's own click finished.
  setTimeout(() => {
    window.addEventListener('pointerdown', end, true)
    window.addEventListener('keydown', end, true)
  }, 0)
}
