/** The user's saved edit templates (files in ~/Movies/CreatorLand/Templates/Edit Templates) and the dialogs that use them. */
import { create } from 'zustand'
import type { EditTemplate } from '@core/templates/editTemplates'
import type { Id } from '@core/model/types'
import { api } from '../../platform/api'
import { duplicateEditTemplate } from '@core/templates/editTemplates'
import { inUserOrder, moveInOrder } from '@core/templates/ordering'

/** Edit templates in the user's order (TP-005), newest first among unordered ones. */
export function orderedEditTemplates(list: readonly EditTemplate[]): EditTemplate[] {
  return inUserOrder(list, (a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** `base`, or `base 2`, `base 3`… so a copy never shares its name. */
export function uniqueName(base: string, taken: readonly string[]): string {
  const set = new Set(taken.map((n) => n.toLowerCase()))
  if (!set.has(base.toLowerCase())) return base
  for (let i = 2; ; i++) if (!set.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`
}

interface EditTemplatesState {
  templates: EditTemplate[]
  loaded: boolean
  /** Template whose "Use template" dialog is open. */
  applying: EditTemplate | null
  /** Clip whose "Replace clip" picker is open. */
  replacing: Id | null
  load(force?: boolean): Promise<void>
  save(t: EditTemplate): Promise<{ ok: true; value: EditTemplate } | { ok: false; error: string }>
  rename(id: string, name: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** TP-005: save a copy under a new name. */
  duplicate(id: string): Promise<{ ok: true; value: EditTemplate } | { ok: false; error: string }>
  /** TP-005: move by `delta` places (±Infinity = first / last); persisted. */
  move(id: string, delta: number): Promise<void>
  remove(id: string): Promise<void>
  openApply(t: EditTemplate | null): void
  openReplace(clipId: Id | null): void
}

export const useEditTemplates = create<EditTemplatesState>((set, get) => ({
  templates: [],
  loaded: false,
  applying: null,
  replacing: null,
  async load(force = false) {
    if (get().loaded && !force) return
    const r = await api.editTemplates.list().catch(() => null)
    set({ templates: r?.ok ? r.value : [], loaded: true })
  },
  async save(t) {
    const r = await api.editTemplates.save(t)
    if (!r.ok) return r
    set({ templates: [r.value, ...get().templates.filter((x) => x.id !== r.value.id)] })
    return r
  },
  async rename(id, name) {
    const r = await api.editTemplates.rename(id, name)
    if (!r.ok) return r
    set({ templates: get().templates.map((t) => (t.id === id ? r.value : t)) })
    return { ok: true }
  },
  async duplicate(id) {
    const t = get().templates.find((x) => x.id === id)
    if (!t) return { ok: false, error: 'Template not found' }
    const copy = duplicateEditTemplate(t, uniqueName(`${t.name} copy`, get().templates.map((x) => x.name)))
    // Right after the original.
    const ordered = orderedEditTemplates(get().templates)
    const r = await get().save(copy)
    if (!r.ok) return r
    await get().move(copy.id, -Infinity)
    await get().move(copy.id, ordered.findIndex((x) => x.id === id) + 1)
    return r
  },
  async move(id, delta) {
    const changes = moveInOrder(orderedEditTemplates(get().templates), id, delta)
    if (!changes.length) return
    const byId = new Map(changes.map((c) => [c.id, c.order]))
    set({ templates: get().templates.map((t) => (byId.has(t.id) ? { ...t, order: byId.get(t.id)! } : t)) })
    for (const t of get().templates) if (byId.has(t.id)) await api.editTemplates.save(t)
  },
  async remove(id) {
    await api.editTemplates.delete(id)
    set({ templates: get().templates.filter((t) => t.id !== id) })
  },
  openApply(applying) {
    set({ applying })
  },
  openReplace(replacing) {
    set({ replacing })
  }
}))
