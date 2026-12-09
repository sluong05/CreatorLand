/** The user's saved edit templates (files in ~/Movies/CreatorLand/Templates/Edit Templates) and the dialogs that use them. */
import { create } from 'zustand'
import type { EditTemplate } from '@core/templates/editTemplates'
import type { Id } from '@core/model/types'
import { api } from '../../platform/api'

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
