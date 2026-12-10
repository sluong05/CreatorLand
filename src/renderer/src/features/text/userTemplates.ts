/** The user's saved text/graphic templates (persisted by the main process). */
import { create } from 'zustand'
import type { GraphicTemplate } from '@core/text/templates'
import { api } from '../../platform/api'
import { createId } from '@core/model/ids'
import { inUserOrder, moveInOrder } from '@core/templates/ordering'
import { uniqueName } from '../templates/editTemplatesState'

interface TemplatesState {
  templates: GraphicTemplate[]
  loaded: boolean
  load(): Promise<void>
  save(t: GraphicTemplate): Promise<{ ok: true } | { ok: false; error: string }>
  remove(id: string): Promise<void>
  /** TP-005: rename (same id, so it persists in place). */
  rename(id: string, name: string): Promise<{ ok: true } | { ok: false; error: string }>
  /** TP-005: a copy under a new name, placed right after the original. */
  duplicate(id: string): Promise<{ ok: true; name: string } | { ok: false; error: string }>
  /** TP-005: move by `delta` places (±Infinity = first / last); persisted. */
  move(id: string, delta: number): Promise<void>
}

/** The user's text templates in their chosen order (oldest first otherwise). */
export function orderedUserTemplates(list: readonly GraphicTemplate[]): GraphicTemplate[] {
  return inUserOrder(list, (a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))
}

export const useUserTemplates = create<TemplatesState>((set, get) => ({
  templates: [],
  loaded: false,
  async load() {
    if (get().loaded) return
    try {
      set({ templates: await api.text.listTemplates(), loaded: true })
    } catch {
      set({ loaded: true })
    }
  },
  async save(t) {
    const r = await api.text.saveTemplate(t)
    if (!r.ok) return r
    set({ templates: [...get().templates.filter((x) => x.id !== r.value.id), r.value] })
    return { ok: true }
  },
  async rename(id, name) {
    const t = get().templates.find((x) => x.id === id)
    const n = name.trim().slice(0, 120)
    if (!t) return { ok: false, error: 'Template not found' }
    if (!n) return { ok: false, error: 'Enter a name' }
    return get().save({ ...t, name: n })
  },
  async duplicate(id) {
    const t = get().templates.find((x) => x.id === id)
    if (!t) return { ok: false, error: 'Template not found' }
    const name = uniqueName(`${t.name} copy`, get().templates.map((x) => x.name))
    const copy: GraphicTemplate = { ...structuredClone(t), id: createId('tpl'), name, createdAt: new Date().toISOString() }
    delete copy.order
    const r = await get().save(copy)
    if (!r.ok) return r
    const ordered = orderedUserTemplates(get().templates.filter((x) => x.id !== copy.id))
    await get().move(copy.id, -Infinity)
    await get().move(copy.id, ordered.findIndex((x) => x.id === id) + 1)
    return { ok: true, name }
  },
  async move(id, delta) {
    const changes = moveInOrder(orderedUserTemplates(get().templates), id, delta)
    if (!changes.length) return
    const byId = new Map(changes.map((c) => [c.id, c.order]))
    set({ templates: get().templates.map((t) => (byId.has(t.id) ? { ...t, order: byId.get(t.id)! } : t)) })
    for (const t of get().templates) if (byId.has(t.id)) await api.text.saveTemplate(t)
  },
  async remove(id) {
    await api.text.deleteTemplate(id)
    set({ templates: get().templates.filter((t) => t.id !== id) })
  }
}))
