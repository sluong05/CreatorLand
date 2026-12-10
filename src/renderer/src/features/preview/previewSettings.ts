/** Preview-only settings (not part of the project): quality, zoom, overlays. Proxy use is `useUi().useProxies`. */
import { create } from 'zustand'

/** Fraction of full device resolution the preview canvas renders at. */
export type PreviewQuality = 1 | 0.5 | 0.25
/** 'fit' = fit to the stage; numbers = canvas px per project px (1 = 100%). */
export type PreviewZoom = 'fit' | 0.25 | 0.5 | 1 | 2

export interface PreviewSettings {
  quality: PreviewQuality
  zoom: PreviewZoom
  showSafeAreas: boolean
  showGrid: boolean
  /** Snap to canvas center/edges and other layers while dragging on the canvas. */
  snapping: boolean
  /** Lower the quality automatically while playback drops frames (PF-005, adaptiveQuality.ts). */
  adaptive: boolean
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
  showGrid: false,
  snapping: true,
  adaptive: false,
  ...load(),
  set(patch) {
    set(patch)
    const { quality, zoom, showSafeAreas, showGrid, snapping, adaptive } = get()
    try {
      localStorage.setItem(KEY, JSON.stringify({ quality, zoom, showSafeAreas, showGrid, snapping, adaptive }))
    } catch {
      /* storage unavailable */
    }
  }
}))
