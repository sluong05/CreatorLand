/** Preview-only settings (not part of the project): quality, zoom, overlays. Proxy use is `useUi().useProxies`. */
import { create } from 'zustand'

/** Fraction of full device resolution the preview canvas renders at. */
export type PreviewQuality = 1 | 0.5 | 0.25
/** 'fit' = fit to the stage; numbers = canvas px per project px (1 = 100%). */
export type PreviewZoom = 'fit' | 0.25 | 0.5 | 1 | 2

export type ScopeMode = 'histogram' | 'waveform' | 'parade' | 'vectorscope'

export interface PreviewSettings {
  quality: PreviewQuality
  zoom: PreviewZoom
  showSafeAreas: boolean
  /** Which safe-zone layout the Safe overlay draws (core/composition/safeZones.ts). */
  safeZone: string
  showGrid: boolean
  /** Snap to canvas center/edges and other layers while dragging on the canvas. */
  snapping: boolean
  /** Video scopes panel over the player (CO-014). */
  showScopes: boolean
  scopeMode: ScopeMode
  /** Before/after split view (CO-018): left of `compareSplit` shows the clip without its colour. Not persisted. */
  compare: boolean
  /** Divider position 0..1 of the canvas width. */
  compareSplit: number
  /** Lower the quality automatically while playback drops frames (PF-005, adaptiveQuality.ts). */
  adaptive: boolean
  /** Rulers along the player edges (KB-034); guides are dragged out of them. */
  showRulers?: boolean
  /** Show the project's guides (KB-034; absent = shown). */
  showGuides?: boolean
  /** Playback fps / dropped-frames meter over the player (PF-016). */
  showFps?: boolean
  /** Loop playback (UI-019): the In/Out range when set, else the whole timeline. */
  loop?: boolean
  set(patch: Partial<Omit<PreviewSettings, 'set'>>): void
}

const KEY = 'creatorland.preview.v1'

function load(): Partial<PreviewSettings> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<PreviewSettings>
  } catch {
    return {}
  }
}

export const usePreviewSettings = create<PreviewSettings>()((set, get) => ({
  quality: 1,
  zoom: 'fit',
  showSafeAreas: false,
  safeZone: 'standard',
  showGrid: false,
  snapping: true,
  showScopes: false,
  scopeMode: 'waveform',
  adaptive: false,
  ...load(),
  compare: false,
  compareSplit: 0.5,
  set(patch) {
    set(patch)
    const { quality, zoom, showSafeAreas, showGrid, snapping, safeZone, showScopes, scopeMode, adaptive, showRulers, showGuides, showFps, loop } = get()
    try {
      localStorage.setItem(KEY, JSON.stringify({ quality, zoom, showSafeAreas, showGrid, snapping, safeZone, showScopes, scopeMode, adaptive, showRulers, showGuides, showFps, loop }))
    } catch {
      /* storage unavailable */
    }
  }
}))
