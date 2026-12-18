/**
 * Preference values and their validation (pure; no storage, no editor). The
 * store that persists and applies them is appPrefs.ts.
 */
import type { Micros } from '@core/model/time'
import type { MediaAsset } from '@core/model/types'

export type AutoProxyMinSize = 720 | 1080 | 1440 | 2160

export interface AppPrefs {
  /** Seconds between automatic saves of the project file (auto-save on). */
  autosaveIntervalSec: number
  /** Length of new photo clips. */
  photoDurationUs: Micros
  /** Length of new text clips added from the Text tab (TP-025). */
  textDurationUs: Micros
  /** Initial length in the Transitions tab. */
  transitionDurationUs: Micros
  /** Timeline snapping when the app starts. */
  snappingDefault: boolean
  /** Find the beats of music automatically when it's added to the timeline. */
  autoBeats: boolean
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
  /** PF-017: make proxies all-intra (every frame a key frame): instant seeks, ~3× larger. Multicam angles always get them. */
  proxyIntra: boolean
  /** Export preset the export dialog starts with ('last' = the settings of the previous export). */
  exportDefaultPreset: string
  /** Version history: snapshots kept per project. */
  versionsKeep: number
  /** Version history: minutes between snapshots while editing. */
  versionsIntervalMin: number
  /** Copy imported media into the project's media folder (projects folder/Media/<project>). */
  copyMediaOnImport: boolean
  /** Canvas of new projects: a preset, or 'auto' = match the first clip added. */
  newProjectAspect: NewProjectAspect
  /** Frame rate of new projects, or 'match' = the first video's rate. */
  newProjectFps: NewProjectFps
  /** Interface size (zoom factor 0.8 … 1.25). */
  uiScale: number
  /** Timeline scrolls to keep the playhead visible during playback. */
  timelineFollowPlayhead: boolean
  /** Timeline zoom of a newly opened project: px per second (0 = fit the project, -1 = keep the current zoom). */
  timelineDefaultZoom: number
  /** Thumbnails on video/photo clips. */
  timelineThumbnails: boolean
  /** Waveforms on audio clips. */
  timelineWaveforms: boolean
  /** Timeline track heights (TL-050). */
  trackDensity?: TrackDensity
  /** Colour theme (PR-010): dark, light, or follow the system appearance. */
  theme: ThemePref
  /** Reduced motion (PR-019): follow the system setting, or force on/off. */
  reduceMotion: ReduceMotionPref
  /** Stronger borders, selection outlines and text (PR-020). */
  highContrast: boolean
  /** ⇧← / ⇧→ step (PR-012): amount in `shiftStepUnit`. */
  shiftStepAmount: number
  shiftStepUnit: 'frames' | 'seconds'
  /** When playback is stopped, put the playhead back where playing started (PR-012). */
  stopReturnsToStart: boolean
  /** Export dialog starts with hardware (VideoToolbox) encoding on when available (PR-005). */
  hardwareEncoding: boolean
  /** Proxy size: the short side of new proxies in pixels (PF-003). */
  proxyResolution: ProxyResolution
  /** Caption style used for new auto captions and imported subtitles (PR-022): a preset id, `user:<id>` or 'plain'. */
  defaultCaptionStyle: string
}

export type TrackDensity = 'compact' | 'normal' | 'large'
export const TRACK_DENSITIES: TrackDensity[] = ['compact', 'normal', 'large']
export type ThemePref = 'dark' | 'light' | 'system'
export type ReduceMotionPref = 'system' | 'on' | 'off'
export type ProxyResolution = 540 | 720 | 1080
export const THEMES: ThemePref[] = ['dark', 'light', 'system']
export const PROXY_RESOLUTIONS: ProxyResolution[] = [540, 720, 1080]

export type NewProjectAspect = '16:9' | '9:16' | '1:1' | '4:5' | '4:3' | '21:9' | 'auto'
export type NewProjectFps = 24 | 25 | 30 | 50 | 60 | 23.976 | 29.97 | 59.94 | 'match'
export const NEW_PROJECT_ASPECTS: NewProjectAspect[] = ['auto', '16:9', '9:16', '1:1', '4:5', '4:3', '21:9']
export const NEW_PROJECT_FPS: NewProjectFps[] = ['match', 23.976, 24, 25, 29.97, 30, 50, 59.94, 60]
export const UI_SCALES = [0.8, 0.9, 1, 1.1, 1.25]
/** px per second choices for the default timeline zoom (-1 = keep, 0 = fit). */
export const TIMELINE_ZOOMS = [-1, 0, 25, 50, 100, 200]

export const DEFAULT_PREFS: AppPrefs = {
  autosaveIntervalSec: 30,
  photoDurationUs: 5_000_000,
  textDurationUs: 5_000_000,
  transitionDurationUs: 800_000,
  snappingDefault: true,
  autoBeats: true,
  rippleDefault: false,
  autoProxy: false,
  autoProxyMinSize: 1440,
  autoProxyHevc: true,
  autoProxyProres: true,
  proxyIntra: false,
  exportDefaultPreset: 'last',
  versionsKeep: 20,
  versionsIntervalMin: 5,
  copyMediaOnImport: false,
  newProjectAspect: '16:9',
  newProjectFps: 30,
  uiScale: 1,
  timelineFollowPlayhead: true,
  timelineDefaultZoom: -1,
  timelineThumbnails: true,
  timelineWaveforms: true,
  trackDensity: 'normal',
  theme: 'dark',
  reduceMotion: 'system',
  highContrast: false,
  shiftStepAmount: 1,
  shiftStepUnit: 'seconds',
  stopReturnsToStart: false,
  hardwareEncoding: true,
  proxyResolution: 540,
  defaultCaptionStyle: 'bold-yellow'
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
    textDurationUs: Math.round(clampNum(r.textDurationUs, 100_000, 600_000_000, d.textDurationUs)),
    transitionDurationUs: Math.round(clampNum(r.transitionDurationUs, 200_000, 3_000_000, d.transitionDurationUs)),
    snappingDefault: bool(r.snappingDefault, d.snappingDefault),
    autoBeats: bool(r.autoBeats, d.autoBeats),
    rippleDefault: bool(r.rippleDefault, d.rippleDefault),
    autoProxy: bool(r.autoProxy, d.autoProxy),
    autoProxyMinSize: ([720, 1080, 1440, 2160] as const).find((s) => s === r.autoProxyMinSize) ?? d.autoProxyMinSize,
    autoProxyHevc: bool(r.autoProxyHevc, d.autoProxyHevc),
    autoProxyProres: bool(r.autoProxyProres, d.autoProxyProres),
    proxyIntra: bool(r.proxyIntra, d.proxyIntra),
    exportDefaultPreset: typeof r.exportDefaultPreset === 'string' && r.exportDefaultPreset.length < 200 ? r.exportDefaultPreset : d.exportDefaultPreset,
    versionsKeep: Math.round(clampNum(r.versionsKeep, 1, 200, d.versionsKeep)),
    versionsIntervalMin: Math.round(clampNum(r.versionsIntervalMin, 1, 120, d.versionsIntervalMin)),
    copyMediaOnImport: bool(r.copyMediaOnImport, d.copyMediaOnImport),
    newProjectAspect: NEW_PROJECT_ASPECTS.find((a) => a === r.newProjectAspect) ?? d.newProjectAspect,
    newProjectFps: NEW_PROJECT_FPS.find((f) => f === r.newProjectFps) ?? d.newProjectFps,
    uiScale: UI_SCALES.find((s) => s === r.uiScale) ?? (typeof r.uiScale === 'number' && Number.isFinite(r.uiScale) ? Math.min(1.25, Math.max(0.8, Math.round(r.uiScale * 20) / 20)) : d.uiScale),
    timelineFollowPlayhead: bool(r.timelineFollowPlayhead, d.timelineFollowPlayhead),
    timelineDefaultZoom: TIMELINE_ZOOMS.find((z) => z === r.timelineDefaultZoom) ?? d.timelineDefaultZoom,
    timelineThumbnails: bool(r.timelineThumbnails, d.timelineThumbnails),
    timelineWaveforms: bool(r.timelineWaveforms, d.timelineWaveforms),
    trackDensity: TRACK_DENSITIES.find((x) => x === r.trackDensity) ?? d.trackDensity,
    theme: THEMES.find((t) => t === r.theme) ?? d.theme,
    reduceMotion: (['system', 'on', 'off'] as const).find((t) => t === r.reduceMotion) ?? d.reduceMotion,
    highContrast: bool(r.highContrast, d.highContrast),
    shiftStepUnit: r.shiftStepUnit === 'frames' || r.shiftStepUnit === 'seconds' ? r.shiftStepUnit : d.shiftStepUnit,
    shiftStepAmount: r.shiftStepUnit === 'frames' ? Math.round(clampNum(r.shiftStepAmount, 1, 600, 5)) : Math.round(clampNum(r.shiftStepAmount, 0.1, 60, d.shiftStepAmount) * 10) / 10,
    stopReturnsToStart: bool(r.stopReturnsToStart, d.stopReturnsToStart),
    hardwareEncoding: bool(r.hardwareEncoding, d.hardwareEncoding),
    proxyResolution: PROXY_RESOLUTIONS.find((x) => x === r.proxyResolution) ?? d.proxyResolution,
    defaultCaptionStyle: typeof r.defaultCaptionStyle === 'string' && r.defaultCaptionStyle.length > 0 && r.defaultCaptionStyle.length < 200 ? r.defaultCaptionStyle : d.defaultCaptionStyle
  }
}

const HEAVY_CODECS = new Set(['prores', 'dnxhd', 'cfhd', 'v210', 'r210', 'qtrle', 'mjpeg', 'rawvideo'])

/**
 * Why the auto-proxy preference wants a proxy for this media, or null.
 */
export function autoProxyReason(m: Pick<MediaAsset, 'kind' | 'width' | 'height' | 'videoCodec' | 'missing' | 'proxyPath'>, p: AppPrefs): string | null {
  if (!p.autoProxy || m.kind !== 'video' || m.missing || m.proxyPath) return null
  const codec = (m.videoCodec ?? '').toLowerCase()
  if (p.autoProxyHevc && codec === 'hevc') return 'HEVC video'
  if (p.autoProxyProres && HEAVY_CODECS.has(codec)) return `${codec === 'prores' ? 'ProRes' : codec.toUpperCase()} video`
  const short = Math.min(m.width ?? 0, m.height ?? 0)
  if (short > p.autoProxyMinSize) return `larger than ${p.autoProxyMinSize}p`
  return null
}

/** The theme actually shown: 'system' follows the OS appearance. */
export function resolveTheme(pref: ThemePref, systemLight: boolean): 'dark' | 'light' {
  return pref === 'system' ? (systemLight ? 'light' : 'dark') : pref
}

/** Whether UI motion is reduced: 'system' follows the OS "Reduce motion". */
export function resolveReduceMotion(pref: ReduceMotionPref, systemReduce: boolean): boolean {
  return pref === 'system' ? systemReduce : pref === 'on'
}

/** ⇧← / ⇧→ step in µs at `fps` (PR-012). */
export function shiftStepUs(p: Pick<AppPrefs, 'shiftStepAmount' | 'shiftStepUnit'>, fps: number): number {
  if (p.shiftStepUnit === 'frames') return Math.round((p.shiftStepAmount * 1e6) / Math.max(1, fps))
  return Math.round(p.shiftStepAmount * 1e6)
}
