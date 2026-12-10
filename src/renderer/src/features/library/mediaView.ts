/** Media panel view options (UI-027, MI-020): thumbnail size and grid / list view, persisted. */
import { create } from 'zustand'

export type MediaThumbSize = 'small' | 'medium' | 'large'
export type MediaViewMode = 'grid' | 'list'

const KEY = 'creatorland.mediaView.v1'

function load(): { size: MediaThumbSize; mode: MediaViewMode } {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return {
      size: r.size === 'small' || r.size === 'large' ? r.size : 'medium',
      mode: r.mode === 'list' ? 'list' : 'grid'
    }
  } catch {
    return { size: 'medium', mode: 'grid' }
  }
}

export const useMediaView = create<{ size: MediaThumbSize; mode: MediaViewMode; set(p: Partial<{ size: MediaThumbSize; mode: MediaViewMode }>): void }>()((set, get) => ({
  ...load(),
  set(p) {
    set(p)
    try {
      localStorage.setItem(KEY, JSON.stringify({ size: get().size, mode: get().mode }))
    } catch {
      /* storage unavailable */
    }
  }
}))
