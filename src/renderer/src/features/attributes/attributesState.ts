/**
 * Attribute clipboard (Copy / Paste attributes) and "Apply to all" actions.
 * The group definitions and the edits themselves live in
 * core/timeline/attributes.ts; this module holds the copied snapshot, the
 * paste dialog's open state and the user's last group choice (persisted).
 */
import { create } from 'zustand'
import {
  ATTRIBUTE_GROUPS,
  applyGroupToAll,
  attributeGroup,
  compatibleGroups,
  extractAttributes,
  pasteAttributes,
  type AttributeGroupId,
  type AttributeSnapshot
} from '@core/timeline/attributes'
import type { Id } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

const LAST_KEY = 'creatorland.pasteAttributes.groups.v1'
const ALL_IDS = new Set<string>(ATTRIBUTE_GROUPS.map((g) => g.id))

function loadLastGroups(): AttributeGroupId[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as unknown
    if (Array.isArray(raw)) return raw.filter((g): g is AttributeGroupId => typeof g === 'string' && ALL_IDS.has(g))
  } catch {
    /* ignore */
  }
  return null
}

function saveLastGroups(groups: readonly AttributeGroupId[]): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(groups))
  } catch {
    /* storage unavailable */
  }
}

interface AttributesState {
  snapshot: AttributeSnapshot | null
  /** Paste dialog open (targets = the selection when it opened). */
  pasteTargets: Id[] | null
  /** Groups ticked last time (null = never pasted: tick everything). */
  lastGroups: AttributeGroupId[] | null
}

export const useAttributes = create<AttributesState>()(() => ({ snapshot: null, pasteTargets: null, lastGroups: loadLastGroups() }))

/** Copy every attribute group of a clip to the attribute clipboard. */
export function copyAttributesFrom(clipId: Id): boolean {
  const c = editorStore.getState().project.clips[clipId]
  if (!c) return false
  const snap = extractAttributes(c)
  useAttributes.setState({ snapshot: snap })
  toast(`Copied the attributes of “${c.name}”`)
  return true
}

/** Command: copy the attributes of the selected clip. */
export function copyAttributes(): void {
  const ids = editorStore.getState().selection.clipIds
  if (ids.length !== 1) return void toast(ids.length ? 'Select one clip to copy its attributes' : 'Select a clip to copy its attributes')
  copyAttributesFrom(ids[0])
}

/** Groups of the clipboard that at least one of the clips can take, in dialog order. */
export function pasteableGroups(snapshot: AttributeSnapshot, targetIds: readonly Id[]): AttributeGroupId[] {
  const p = editorStore.getState().project
  const set = new Set<AttributeGroupId>()
  for (const id of targetIds) {
    const c = p.clips[id]
    if (c && c.id !== snapshot.sourceClipId) for (const g of compatibleGroups(snapshot, c)) set.add(g)
  }
  return ATTRIBUTE_GROUPS.map((g) => g.id).filter((g) => set.has(g))
}

/** Command: open the paste dialog for the selected clips. */
export function requestPasteAttributes(): void {
  const { snapshot } = useAttributes.getState()
  if (!snapshot) return void toast('Copy a clip’s attributes first (right-click a clip › Copy attributes)')
  const ids = editorStore.getState().selection.clipIds.filter((id) => id !== snapshot.sourceClipId)
  if (!ids.length) return void toast('Select the clips to paste the attributes onto')
  if (!pasteableGroups(snapshot, ids).length) return void toast('The selected clips cannot take any of the copied attributes', 'error')
  useAttributes.setState({ pasteTargets: ids })
}

export function closePasteDialog(): void {
  useAttributes.setState({ pasteTargets: null })
}

/** Paste the chosen groups onto clips as one undo step; remembers the choice. Returns clips changed. */
export function pasteAttributesNow(groups: readonly AttributeGroupId[], targetIds: readonly Id[]): number {
  const { snapshot } = useAttributes.getState()
  if (!snapshot) return 0
  saveLastGroups(groups)
  useAttributes.setState({ lastGroups: [...groups] })
  const r = editorStore.getState().apply('Paste attributes', (p) => pasteAttributes(p, targetIds, snapshot, groups))
  if (!r.ok) {
    toast(r.error, 'error')
    return 0
  }
  const n = r.value.changed.length
  const speedMiss = r.value.skipped.filter((s) => s.group === 'speed' && !/have no/.test(s.reason))
  toast(`Pasted attributes onto ${n} clip${n === 1 ? '' : 's'}${speedMiss.length ? ` (speed skipped on ${speedMiss.length}: ${speedMiss[0].reason})` : ''}`, 'success')
  return n
}

/** "Apply to all" of a properties-panel section: one undo step. */
export function applyToAll(clipId: Id, group: AttributeGroupId): void {
  const label = `Apply ${attributeGroup(group).label.toLowerCase()} to all`
  const r = editorStore.getState().apply(label, (p) => applyGroupToAll(p, clipId, group))
  if (r.ok) toast(`Applied to ${r.value} other clip${r.value === 1 ? '' : 's'} on the track`, 'success')
  else toast(r.error, 'error')
}
