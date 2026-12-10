/**
 * Favourite and recently used fonts (TX-005), kept in the renderer's local
 * storage (inside the app data folder), so they survive restarts.
 */
import { create } from 'zustand'
import { pushRecentFont, toggleFavoriteFont } from '@core/text/fontSearch'

const KEY = 'creatorland.fontPrefs.v1'

interface Stored {
  favorites: string[]
  recent: string[]
}

function read(): Stored {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Stored>
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 200).slice(0, 500) : [])
    return { favorites: strings(raw.favorites), recent: strings(raw.recent) }
  } catch {
    return { favorites: [], recent: [] }
  }
}

function write(s: Stored): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage full or unavailable: prefs just don't persist */
  }
}

interface FontPrefsState extends Stored {
  toggleFavorite(font: string): void
  used(font: string): void
}

export const useFontPrefs = create<FontPrefsState>((set, get) => ({
  ...read(),
  toggleFavorite(font) {
    const favorites = toggleFavoriteFont(get().favorites, font)
    set({ favorites })
    write({ favorites, recent: get().recent })
  },
  used(font) {
    const recent = pushRecentFont(get().recent, font)
    set({ recent })
    write({ favorites: get().favorites, recent })
  }
}))
