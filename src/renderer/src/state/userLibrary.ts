/**
 * Renderer side of the user's library data (core/library/userLibrary.ts):
 * favourites, recents, saved presets, brand kit, recent colours and the
 * default text style. Loaded once from the main process at startup; every
 * change updates this store at once and is written back (debounced) to the
 * JSON file in the app data folder, so it survives restarts and works in
 * every project.
 */
import { create } from 'zustand'
import {
  emptyUserLibrary,
  isFavorite,
  pushRecent,
  pushRecentColor,
  toggleFavorite,
  type LibraryKind,
  type UserLibrary
} from '@core/library/userLibrary'
import { api } from '../platform/api'
import { toast } from './ui'

interface UserLibraryState {
  lib: UserLibrary
  loaded: boolean
  load(): Promise<void>
  /** Apply a change (pure function of the library). Errors from `fn` are shown as a toast and return false. */
  update(fn: (lib: UserLibrary) => UserLibrary): boolean
  /** Resolves when pending changes are on disk (tests, before quitting). */
  flush(): Promise<void>
}

const SAVE_DELAY = 250
let timer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> = Promise.resolve()
let dirty = false

function scheduleSave(): void {
  dirty = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void writeNow(), SAVE_DELAY)
}

function writeNow(): Promise<void> {
  if (timer) clearTimeout(timer)
  timer = null
  if (!dirty) return saving
  dirty = false
  const lib = useUserLibrary.getState().lib
  saving = saving.then(async () => {
    const r = await api.userLibrary.set(lib)
    if (!r.ok) toast(`Could not save your library: ${r.error}`, 'error')
  })
  return saving
}

let loading: Promise<void> | null = null

export const useUserLibrary = create<UserLibraryState>()((set, get) => ({
  lib: emptyUserLibrary(),
  loaded: false,
  load() {
    loading ??= api.userLibrary
      .get()
      .then((stored) => {
        // Changes made before the file was read win for their own kinds; the rest comes from disk.
        const local = get().lib
        const merged: UserLibrary = dirty
          ? {
              ...stored,
              favorites: { ...stored.favorites, ...local.favorites },
              recents: { ...stored.recents, ...local.recents },
              presets: [...stored.presets, ...local.presets.filter((p) => !stored.presets.some((s) => s.id === p.id))]
            }
          : stored
        set({ lib: merged, loaded: true })
      })
      .catch(() => set({ loaded: true }))
    return loading
  },
  update(fn) {
    let next: UserLibrary
    try {
      next = fn(get().lib)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
      return false
    }
    if (next === get().lib) return true
    set({ lib: next })
    scheduleSave()
    return true
  },
  flush: () => writeNow()
}))

/** Load the library at startup (idempotent). */
export function loadUserLibrary(): void {
  void useUserLibrary.getState().load()
}

export const userLib = (): UserLibrary => useUserLibrary.getState().lib

/** Record that a library item was used (applied / added): it moves to the front of "Recent". */
export function markUsed(kind: LibraryKind, id: string | null | undefined): void {
  if (!id) return
  useUserLibrary.getState().update((l) => pushRecent(l, kind, id))
}

export function toggleFavoriteItem(kind: LibraryKind, id: string): void {
  const on = !isFavorite(userLib(), kind, id)
  useUserLibrary.getState().update((l) => toggleFavorite(l, kind, id, on))
}

/** Remember a colour picked in any colour field. */
export function markColorUsed(color: string): void {
  useUserLibrary.getState().update((l) => pushRecentColor(l, color))
}

/** Is the item starred? (React hook) */
export function useIsFavorite(kind: LibraryKind, id: string): boolean {
  return useUserLibrary((s) => !!s.lib.favorites[kind]?.includes(id))
}

// Test hook (renderer-only, no privileged access).
;(window as unknown as { __clUserLib?: unknown }).__clUserLib = {
  get: () => useUserLibrary.getState().lib,
  flush: () => useUserLibrary.getState().flush(),
  update: (fn: (l: UserLibrary) => UserLibrary) => useUserLibrary.getState().update(fn)
}
