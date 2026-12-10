/** The user's saved text and caption styles (persisted by the main process in the app data folder). */
import { create } from 'zustand'
import type { SavedTextStyle } from '@core/text/textLook'
import { api } from '../../platform/api'

interface StylesState {
  styles: SavedTextStyle[]
  loaded: boolean
  load(): Promise<void>
  save(s: SavedTextStyle): Promise<{ ok: true } | { ok: false; error: string }>
  remove(id: string): Promise<void>
}

export const useTextStyles = create<StylesState>((set, get) => ({
  styles: [],
  loaded: false,
  async load() {
    if (get().loaded) return
    try {
      set({ styles: await api.text.listStyles(), loaded: true })
    } catch {
      set({ loaded: true })
    }
  },
  async save(s) {
    const r = await api.text.saveStyle(s)
    if (!r.ok) return r
    set({ styles: [...get().styles.filter((x) => x.id !== r.value.id), r.value] })
    return { ok: true }
  },
  async remove(id) {
    await api.text.deleteStyle(id)
    set({ styles: get().styles.filter((s) => s.id !== id) })
  }
}))
