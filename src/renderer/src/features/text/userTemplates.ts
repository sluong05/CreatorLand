/** The user's saved text/graphic templates (persisted by the main process). */
import { create } from 'zustand'
import type { GraphicTemplate } from '@core/text/templates'
import { api } from '../../platform/api'

interface TemplatesState {
  templates: GraphicTemplate[]
  loaded: boolean
  load(): Promise<void>
  save(t: GraphicTemplate): Promise<{ ok: true } | { ok: false; error: string }>
  remove(id: string): Promise<void>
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
  async remove(id) {
    await api.text.deleteTemplate(id)
    set({ templates: get().templates.filter((t) => t.id !== id) })
  }
}))
