/**
 * Export presets: named bundles of export settings (format, codec, size,
 * frame rate, quality, audio). Built-ins cover common delivery targets using
 * only options the encoder already supports; users can save their own (kept
 * in the renderer's localStorage). Pure, shared, unit-tested.
 */
import { normalizeSettings, sizeForPreset, type ExportSettings } from './export'

/** The settings a preset carries (never the range or output path). */
export type PresetSettings = Partial<Omit<ExportSettings, 'range' | 'outputPath' | 'width' | 'height' | 'fps'>>

export interface ExportPreset {
  id: string
  name: string
  /** One-line description shown under the menu. */
  description?: string
  builtIn?: boolean
  /**
   * Output size: an exact size, a short side keeping the project's aspect
   * ratio, or the project's own size.
   */
  size: { width: number; height: number } | { short: number } | 'project'
  /** Frame rate, or the project's. */
  fps: number | 'project'
  settings: PresetSettings
  /**
   * Upload target (Instagram Reels / TikTok). Frame rate and bitrate follow the
   * project (`socialFps` / `socialBitrateKbps`) and the dialog adds the
   * platform's checks, burned-in captions and safe-area fix.
   */
  platform?: SocialPlatform
}

export type SocialPlatform = 'reels' | 'tiktok'

export interface SocialTarget {
  id: SocialPlatform
  name: string
  presetId: string
  /** Safe-area guide (core/text/captionTools SAFE_AREAS id) used for the caption check. */
  safeAreaId: string
  /** Longest upload the platform takes (seconds). */
  maxSeconds: number
  /** Past this the platform still takes it, with a caveat (`longNote`). */
  longSeconds: number
  longNote: string
  /** Largest file the platform takes. */
  maxBytes: number
}

/**
 * Upload limits as published Dec 2026: Reels 1080×1920, 23–60 fps, H.264/AAC,
 * up to 20 min and 4 GB (over 3 min not recommended to new viewers); TikTok
 * (Content Posting API media requirements) 23–60 fps, H.264, up to 10 min and
 * 4 GB, every account can post 3 min.
 */
export const SOCIAL_TARGETS: SocialTarget[] = [
  {
    id: 'reels',
    name: 'Instagram Reels',
    presetId: 'builtin:instagram-reels',
    safeAreaId: 'vertical-reels',
    maxSeconds: 20 * 60,
    longSeconds: 3 * 60,
    longNote: 'Reels longer than 3 minutes are not recommended to people who do not follow you',
    maxBytes: 4 * 1024 ** 3
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    presetId: 'builtin:tiktok',
    safeAreaId: 'vertical-short',
    maxSeconds: 10 * 60,
    longSeconds: 3 * 60,
    longNote: 'Every TikTok account can post 3 minutes; longer videos need an account that allows 5 or 10 minutes',
    maxBytes: 4 * 1024 ** 3
  }
]

export function socialTarget(id: SocialPlatform | undefined): SocialTarget | undefined {
  return SOCIAL_TARGETS.find((t) => t.id === id)
}

/**
 * Upload frame rate for a project frame rate: both platforms take 23–60 fps.
 * Faster projects are halved when that lands in range (119.88 → 59.94),
 * otherwise capped at 60; slower ones go to 30.
 */
export function socialFps(projectFps: number): number {
  if (!(projectFps > 0)) return 30
  if (projectFps > 60.01) return projectFps / 2 <= 60.01 ? Math.round((projectFps / 2) * 1000) / 1000 : 60
  return projectFps < 23 ? 30 : projectFps
}

/** H.264 bitrate for uploads: high enough that the platform's re-encode starts clean, under Reels' 25 Mbit/s. */
export function socialBitrateKbps(fps: number): number {
  return fps > 31 ? 20_000 : 14_000
}

const AUDIO_AAC: PresetSettings = { includeAudio: true, audioCodec: 'aac', audioBitrateKbps: 256, sampleRate: 48_000, channels: 2 }

const SOCIAL_SETTINGS: PresetSettings = {
  format: 'mp4',
  videoCodec: 'h264',
  rateControl: 'bitrate',
  videoBitrateKbps: 20_000,
  ...AUDIO_AAC,
  loudnessTarget: -14
}

export const BUILT_IN_EXPORT_PRESETS: ExportPreset[] = [
  {
    id: 'builtin:instagram-reels',
    name: 'Instagram Reels (1080×1920)',
    description: 'Ready to upload: H.264 MP4, 1080×1920, up to 60 fps at 20 Mbit/s, AAC at -14 LUFS, captions burned in',
    builtIn: true,
    platform: 'reels',
    size: { width: 1080, height: 1920 },
    fps: 'project',
    settings: SOCIAL_SETTINGS
  },
  {
    id: 'builtin:tiktok',
    name: 'TikTok (1080×1920)',
    description: 'Ready to upload: H.264 MP4, 1080×1920, up to 60 fps at 20 Mbit/s, AAC at -14 LUFS, captions burned in',
    builtIn: true,
    platform: 'tiktok',
    size: { width: 1080, height: 1920 },
    fps: 'project',
    settings: SOCIAL_SETTINGS
  },
  {
    id: 'builtin:vertical-1080p30',
    name: 'Vertical short video (1080×1920, 30 fps)',
    description: 'H.264 MP4 at 16 Mbit/s for phone-first platforms',
    builtIn: true,
    size: { width: 1080, height: 1920 },
    fps: 30,
    settings: { format: 'mp4', videoCodec: 'h264', rateControl: 'bitrate', videoBitrateKbps: 16_000, ...AUDIO_AAC }
  },
  {
    id: 'builtin:youtube-1080p60',
    name: 'Widescreen 1080p (1920×1080, 60 fps)',
    description: 'H.264 MP4 at 24 Mbit/s for video sites',
    builtIn: true,
    size: { width: 1920, height: 1080 },
    fps: 60,
    settings: { format: 'mp4', videoCodec: 'h264', rateControl: 'bitrate', videoBitrateKbps: 24_000, ...AUDIO_AAC, audioBitrateKbps: 320 }
  },
  {
    id: 'builtin:4k',
    name: '4K (2160p, project frame rate)',
    description: 'HEVC MP4, high quality, keeps the project aspect ratio',
    builtIn: true,
    size: { short: 2160 },
    fps: 'project',
    settings: { format: 'mp4', videoCodec: 'hevc', rateControl: 'quality', quality: 'high', ...AUDIO_AAC, audioBitrateKbps: 320 }
  },
  {
    id: 'builtin:square-1080',
    name: 'Square (1080×1080, 30 fps)',
    description: 'H.264 MP4 at 12 Mbit/s for feeds',
    builtIn: true,
    size: { width: 1080, height: 1080 },
    fps: 30,
    settings: { format: 'mp4', videoCodec: 'h264', rateControl: 'bitrate', videoBitrateKbps: 12_000, ...AUDIO_AAC }
  },
  {
    id: 'builtin:prores-master',
    name: 'ProRes 422 HQ master (project size)',
    description: 'MOV with uncompressed 24-bit audio for archiving and finishing',
    builtIn: true,
    size: 'project',
    fps: 'project',
    settings: { format: 'mov', videoCodec: 'prores', proresProfile: 'hq', includeAudio: true, audioCodec: 'pcm', bitDepth: 24, sampleRate: 48_000, channels: 2 }
  }
]

/** Apply a preset on top of the current settings. Returns normalized settings. */
export function applyExportPreset(current: ExportSettings, preset: ExportPreset, project: { width: number; height: number; fps: number }): ExportSettings {
  let width = project.width
  let height = project.height
  if (preset.size !== 'project') {
    if ('short' in preset.size) ({ width, height } = sizeForPreset(project.width, project.height, preset.size.short))
    else ({ width, height } = preset.size)
  }
  let fps = preset.fps === 'project' ? project.fps : preset.fps
  if (preset.platform) {
    fps = socialFps(fps)
    return normalizeSettings({ ...current, ...preset.settings, width, height, fps, videoBitrateKbps: socialBitrateKbps(fps), alpha: false })
  }
  return normalizeSettings({ ...current, ...preset.settings, width, height, fps })
}

/**
 * The resolution menu entry matching a preset's size (so the dialog shows it):
 * 'project', a RESOLUTION_PRESETS id, or 'custom'.
 */
export function resolutionChoiceFor(preset: ExportPreset): string {
  if (preset.size === 'project') return 'project'
  if ('short' in preset.size) return `${preset.size.short}p`
  return 'custom'
}

const PRESET_KEYS: (keyof PresetSettings)[] = [
  'format',
  'videoCodec',
  'hardware',
  'rateControl',
  'quality',
  'videoBitrateKbps',
  'encoderSpeed',
  'proresProfile',
  'includeAudio',
  'audioCodec',
  'audioBitrateKbps',
  'sampleRate',
  'channels',
  'bitDepth',
  'frameMode',
  'jpgQuality',
  'loudnessTarget'
]

/** A user preset from the dialog's current settings (exact size and frame rate). */
export function presetFromSettings(id: string, name: string, s: ExportSettings): ExportPreset {
  const settings: PresetSettings = {}
  for (const k of PRESET_KEYS) (settings as Record<string, unknown>)[k] = s[k]
  return { id, name: name.trim().slice(0, 80) || 'My preset', size: { width: s.width, height: s.height }, fps: s.fps, settings }
}

/** Validate presets read from storage; drops anything malformed. */
export function sanitizeUserPresets(raw: unknown): ExportPreset[] {
  if (!Array.isArray(raw)) return []
  const out: ExportPreset[] = []
  for (const p of raw.slice(0, 100)) {
    if (!p || typeof p !== 'object') continue
    const { id, name, size, fps, settings } = p as Record<string, unknown>
    if (typeof id !== 'string' || !id.startsWith('user:') || typeof name !== 'string' || !name.trim()) continue
    const okSize =
      size === 'project' ||
      (!!size && typeof size === 'object' && (('short' in size && Number.isFinite((size as { short: unknown }).short)) || (Number.isFinite((size as { width?: unknown }).width) && Number.isFinite((size as { height?: unknown }).height))))
    if (!okSize) continue
    if (!(fps === 'project' || (typeof fps === 'number' && fps >= 1 && fps <= 240))) continue
    if (!settings || typeof settings !== 'object') continue
    const clean: PresetSettings = {}
    for (const k of PRESET_KEYS) if (k in (settings as object)) (clean as Record<string, unknown>)[k] = (settings as Record<string, unknown>)[k]
    out.push({ id, name: name.slice(0, 80), size: size as ExportPreset['size'], fps: fps as ExportPreset['fps'], settings: clean })
  }
  return out
}
