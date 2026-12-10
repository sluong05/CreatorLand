/**
 * Application preferences edited in Settings (⌘,). Persisted in localStorage
 * like the other renderer prefs. Prefs that already had their own store keep
 * it (auto-save on/off: state/session.ts, freeze length: timeline/freezePref.ts,
 * preview quality: preview/previewSettings.ts, proxies on/off: state/ui.ts); the
 * Settings dialog edits those stores directly, so every setting has one home.
 *
 * Every value here takes effect: `applyPrefs` pushes them into core defaults
 * and the editor store, and the readers below are used where the value matters.
 */
import { create } from 'zustand'
import { setDefaultImageDuration } from '@core/model/factories'
import type { Micros } from '@core/model/time'
import type { MediaAsset } from '@core/model/types'
import { editorStore } from '../../state/editor'

export type AutoProxyMinSize = 720 | 1080 | 1440 | 2160

export interface AppPrefs {
  /** Seconds between automatic saves of the project file (auto-save on). */
  autosaveIntervalSec: number
  /** Length of new photo clips. */
  photoDurationUs: Micros
  /** Initial length in the Transitions tab. */
  transitionDurationUs: Micros
  /** Timeline snapping when the app starts. */
  snappingDefault: boolean
  /** Ripple editing when the app starts. */
  rippleDefault: boolean
  /** Create edit proxies automatically on import for heavy media. */
  autoProxy: boolean
  /** ... for video whose short side is above this many pixels. */
  autoProxyMinSize: AutoProxyMinSize
  /** ... for HEVC (H.265) video at any size. */
  autoProxyHevc: boolean
  /** ... for ProRes / DNxHD and other intermediate codecs at any size. */
  autoProxyProres: boolean
  /** Export preset the export dialog starts with ('last' = the settings of the previous export). */
  exportDefaultPreset: string
}

export const DEFAULT_PREFS: AppPrefs = {
  autosaveIntervalSec: 30,
  photoDurationUs: 5_000_000,
  transitionDurationUs: 800_000,
  snappingDefault: true,
  rippleDefault: false,
  autoProxy: false,
  autoProxyMinSize: 1440,
  autoProxyHevc: true,
  autoProxyProres: true,
  exportDefaultPreset: 'last'
}

export const PREFS_KEY = 'creatorland.prefs.v1'

const clampNum = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback)
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)

/** Validate prefs read from storage (or patched by the UI): bad values fall back to defaults. */
export function sanitizePrefs(raw: unknown): AppPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof AppPrefs, unknown>>
  const d = DEFAULT_PREFS
  return {
    autosaveIntervalSec: Math.round(clampNum(r.autosaveIntervalSec, 10, 600, d.autosaveIntervalSec)),
    photoDurationUs: Math.round(clampNum(r.photoDurationUs, 100_000, 600_000_000, d.photoDurationUs)),
    transitionDurationUs: Math.round(clampNum(r.transitionDurationUs, 200_000, 3_000_000, d.transitionDurationUs)),
    snappingDefault: bool(r.snappingDefault, d.snappingDefault),
    rippleDefault: bool(r.rippleDefault, d.rippleDefault),
    autoProxy: bool(r.autoProxy, d.autoProxy),
    autoProxyMinSize: ([720, 1080, 1440, 2160] as const).find((s) => s === r.autoProxyMinSize) ?? d.autoProxyMinSize,
    autoProxyHevc: bool(r.autoProxyHevc, d.autoProxyHevc),
    autoProxyProres: bool(r.autoProxyProres, d.autoProxyProres),
    exportDefaultPreset: typeof r.exportDefaultPreset === 'string' && r.exportDefaultPreset.length < 200 ? r.exportDefaultPreset : d.exportDefaultPreset
  }
}

function load(): AppPrefs {
  try {
    return sanitizePrefs(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}'))
  } catch {
    return { ...DEFAULT_PREFS }
  }
}

interface PrefsState extends AppPrefs {
  set(patch: Partial<AppPrefs>): void
  reset(): void
}

function pick(s: PrefsState): AppPrefs {
  const out = {} as Record<string, unknown>
  for (const k of Object.keys(DEFAULT_PREFS)) out[k] = (s as unknown as Record<string, unknown>)[k]
  return out as unknown as AppPrefs
}

export const usePrefs = create<PrefsState>()((set, get) => ({
  ...load(),
  set(patch) {
    const next = sanitizePrefs({ ...pick(get()), ...patch })
    set(next)
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
    applyCoreDefaults(next)
    if ('snappingDefault' in patch) editorStore.getState().setSnapping(next.snappingDefault)
    if ('rippleDefault' in patch) editorStore.getState().setRippleMode(next.rippleDefault)
  },
  reset() {
    get().set({ ...DEFAULT_PREFS })
  }
}))

export const prefs = (): AppPrefs => pick(usePrefs.getState())

function applyCoreDefaults(p: AppPrefs): void {
  setDefaultImageDuration(p.photoDurationUs)
}

let applied = false
/** Push the saved prefs into the editor once at startup (snapping/ripple defaults, photo length). */
export function applyPrefsAtStartup(): void {
  if (applied) return
  applied = true
  const p = prefs()
  applyCoreDefaults(p)
  editorStore.getState().setSnapping(p.snappingDefault)
  editorStore.getState().setRippleMode(p.rippleDefault)
}

/** Milliseconds between automatic project-file saves. */
export function autosaveFileMs(): number {
  return usePrefs.getState().autosaveIntervalSec * 1000
}

const HEAVY_CODECS = new Set(['prores', 'dnxhd', 'cfhd', 'v210', 'r210', 'qtrle', 'mjpeg', 'rawvideo'])

/**
 * Why the auto-proxy preference wants a proxy for this media, or null. Pure
 * except for reading the prefs (pass them in tests).
 */
export function autoProxyReason(m: Pick<MediaAsset, 'kind' | 'width' | 'height' | 'videoCodec' | 'missing' | 'proxyPath'>, p: AppPrefs = prefs()): string | null {
  if (!p.autoProxy || m.kind !== 'video' || m.missing || m.proxyPath) return null
  const codec = (m.videoCodec ?? '').toLowerCase()
  if (p.autoProxyHevc && codec === 'hevc') return 'HEVC video'
  if (p.autoProxyProres && HEAVY_CODECS.has(codec)) return `${codec === 'prores' ? 'ProRes' : codec.toUpperCase()} video`
  const short = Math.min(m.width ?? 0, m.height ?? 0)
  if (short > p.autoProxyMinSize) return `larger than ${p.autoProxyMinSize}p`
  return null
}
