/** UI-only state: panel sizes, active tabs, toasts. Persisted layout lives in localStorage. */
import { create } from 'zustand'

export type LibraryTab = 'media' | 'audio' | 'text' | 'transitions' | 'effects' | 'filters'

export interface Layout {
  leftWidth: number
  rightWidth: number
  timelineHeight: number
}

export interface Toast {
  id: number
  kind: 'info' | 'error' | 'success'
  message: string
}

interface UiState {
  layout: Layout
  libraryTab: LibraryTab
  toasts: Toast[]
  setLayout(patch: Partial<Layout>): void
  setLibraryTab(tab: LibraryTab): void
  toast(message: string, kind?: Toast['kind']): void
  dismissToast(id: number): void
}

const LAYOUT_KEY = 'creatorland.layout.v1'
const DEFAULT_LAYOUT: Layout = { leftWidth: 320, rightWidth: 320, timelineHeight: 300 }

function loadLayout(): Layout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (raw) return { ...DEFAULT_LAYOUT, ...(JSON.parse(raw) as Partial<Layout>) }
  } catch {
    /* ignore corrupt layout */
  }
  return DEFAULT_LAYOUT
}

let toastSeq = 0

export const useUi = create<UiState>()((set, get) => ({
  layout: loadLayout(),
  libraryTab: 'media',
  toasts: [],
  setLayout(patch) {
    const layout = { ...get().layout, ...patch }
    set({ layout })
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
    } catch {
      /* storage unavailable */
    }
  },
  setLibraryTab(libraryTab) {
    set({ libraryTab })
  },
  toast(message, kind = 'info') {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, message }] }))
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 6000 : 3000)
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  }
}))

export const toast = (message: string, kind?: Toast['kind']): void => useUi.getState().toast(message, kind)
