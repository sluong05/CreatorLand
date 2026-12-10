/** Saved export presets (built-ins + the user's own, persisted in localStorage). */
import { create } from 'zustand'
import { BUILT_IN_EXPORT_PRESETS, presetFromSettings, sanitizeUserPresets, type ExportPreset } from '@shared/exportPresets'
import type { ExportSettings } from '@shared/export'

export const USER_PRESETS_KEY = 'creatorland.exportPresets.v1'

function load(): ExportPreset[] {
  try {
    return sanitizeUserPresets(JSON.parse(localStorage.getItem(USER_PRESETS_KEY) ?? '[]'))
  } catch {
    return []
  }
}

interface PresetState {
  user: ExportPreset[]
  save(name: string, settings: ExportSettings): ExportPreset
  remove(id: string): void
}

function persist(user: ExportPreset[]): void {
  try {
    localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(user))
  } catch {
    /* storage unavailable */
  }
}

export const useExportPresets = create<PresetState>()((set, get) => ({
  user: load(),
  save(name, settings) {
    // Same name replaces the old preset.
    const existing = get().user.find((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase())
    const preset = presetFromSettings(existing?.id ?? `user:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name, settings)
    const user = existing ? get().user.map((p) => (p.id === existing.id ? preset : p)) : [...get().user, preset]
    set({ user })
    persist(user)
    return preset
  },
  remove(id) {
    const user = get().user.filter((p) => p.id !== id)
    set({ user })
    persist(user)
  }
}))

export function findPreset(id: string): ExportPreset | undefined {
  return BUILT_IN_EXPORT_PRESETS.find((p) => p.id === id) ?? useExportPresets.getState().user.find((p) => p.id === id)
}
