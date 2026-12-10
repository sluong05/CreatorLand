/** Platform safe-area guide shown on the preview (TX-055). Preview-only, remembered across sessions. */
import { create } from 'zustand'
import { SAFE_AREAS } from '@core/text/captionTools'

const KEY = 'creatorland.captionSafeArea.v1'

function load(): string {
  try {
    const v = localStorage.getItem(KEY) ?? 'none'
    return SAFE_AREAS.some((a) => a.id === v) ? v : 'none'
  } catch {
    return 'none'
  }
}

export const useSafeArea = create<{ id: string; set(id: string): void }>()((set) => ({
  id: load(),
  set(id) {
    set({ id })
    try {
      localStorage.setItem(KEY, id)
    } catch {
      /* ignore */
    }
  }
}))
