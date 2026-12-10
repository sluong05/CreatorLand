/** UI-only state: panel sizes, active tabs, toasts. Persisted layout lives in localStorage. */
import { create } from 'zustand'

export type LibraryTab = 'media' | 'audio' | 'text' | 'stickers' | 'sounds' | 'transitions' | 'effects' | 'filters' | 'templates' | 'ai' | 'smartcut'

export interface Layout {
  leftWidth: number
  rightWidth: number
  timelineHeight: number
  /** Hidden panels (UI-003); absent = shown. */
  hideLibrary?: boolean
  hideProperties?: boolean
  hideTimeline?: boolean
}

/** Panels that can be hidden (View menu, toolbar toggles). */
export type LayoutPanel = 'library' | 'properties' | 'timeline'
const HIDE_KEY: Record<LayoutPanel, 'hideLibrary' | 'hideProperties' | 'hideTimeline'> = { library: 'hideLibrary', properties: 'hideProperties', timeline: 'hideTimeline' }

export interface Toast {
  id: number
  kind: 'info' | 'error' | 'success'
  message: string
  /** Optional button on the toast (UI-016, e.g. Undo). Running it dismisses the toast. */
  action?: ToastAction
}

export interface ToastAction {
  label: string
  run(): void
}

interface UiState {
  layout: Layout
  libraryTab: LibraryTab
  toasts: Toast[]
  /** Preview decodes low-res proxies when they exist (see core/model/mediaPaths.ts). Persisted. */
  useProxies: boolean
  setUseProxies(on: boolean): void
  setLayout(patch: Partial<Layout>): void
  /** Show or hide a panel (toggles when `show` is omitted). */
  togglePanel(panel: LayoutPanel, show?: boolean): void
  /** Default sizes, every panel shown. */
  resetLayout(): void
  setLibraryTab(tab: LibraryTab): void
  toast(message: string, kind?: Toast['kind'], action?: ToastAction): void
  dismissToast(id: number): void
}

const LAYOUT_KEY = 'creatorland.layout.v1'
export const DEFAULT_LAYOUT: Layout = { leftWidth: 320, rightWidth: 320, timelineHeight: 300 }

/** Stored layout -> valid layout (bad sizes fall back to the defaults). */
export function sanitizeLayout(raw: unknown): Layout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const size = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 100 && v <= 5000 ? Math.round(v) : d)
  const out: Layout = { leftWidth: size(r.leftWidth, DEFAULT_LAYOUT.leftWidth), rightWidth: size(r.rightWidth, DEFAULT_LAYOUT.rightWidth), timelineHeight: size(r.timelineHeight, DEFAULT_LAYOUT.timelineHeight) }
  for (const k of ['hideLibrary', 'hideProperties', 'hideTimeline'] as const) if (r[k] === true) out[k] = true
  return out
}

function loadLayout(): Layout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (raw) return sanitizeLayout(JSON.parse(raw))
  } catch {
    /* ignore corrupt layout */
  }
  return DEFAULT_LAYOUT
}

const PROXY_KEY = 'creatorland.useProxies'

function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}

let toastSeq = 0

export const useUi = create<UiState>()((set, get) => ({
  layout: loadLayout(),
  libraryTab: 'media',
  toasts: [],
  useProxies: loadFlag(PROXY_KEY, true),
  setUseProxies(useProxies) {
    set({ useProxies })
    try {
      localStorage.setItem(PROXY_KEY, useProxies ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  },
  setLayout(patch) {
    const layout = { ...get().layout, ...patch }
    set({ layout })
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
    } catch {
      /* storage unavailable */
    }
  },
  togglePanel(panel, show) {
    const k = HIDE_KEY[panel]
    const hidden = show === undefined ? !get().layout[k] : !show
    const layout = { ...get().layout }
    if (hidden) layout[k] = true
    else delete layout[k]
    set({ layout })
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
    } catch {
      /* storage unavailable */
    }
  },
  resetLayout() {
    const layout = { ...DEFAULT_LAYOUT }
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
  toast(message, kind = 'info', action) {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, message, ...(action ? { action } : {}) }] }))
    // Toasts with a button stay longer so there is time to reach it.
    setTimeout(() => get().dismissToast(id), action ? 8000 : kind === 'error' ? 6000 : 3000)
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  }
}))

export const toast = (message: string, kind?: Toast['kind'], action?: ToastAction): void => useUi.getState().toast(message, kind, action)
