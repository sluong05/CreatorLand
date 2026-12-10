/**
 * Export settings, jobs and the pure helpers both processes use.
 *
 * The renderer builds an `ExportSettings` in the export dialog, main validates
 * it (`validateExportSettings`) and turns it into FFmpeg arguments
 * (`src/main/export/ffmpegArgs.ts`). Frames are rendered by the SAME renderer
 * code as the preview (see docs/ARCHITECTURE.md §5 and §5.2).
 */

export type ExportFormat = 'mp4' | 'mov' | 'webm' | 'mp3' | 'wav' | 'png' | 'jpg' | 'm4a' | 'flac' | 'gif'
export type VideoCodec = 'h264' | 'hevc' | 'prores' | 'vp9' | 'av1'
export type AudioCodec = 'aac' | 'opus' | 'pcm' | 'mp3' | 'flac'
export type ProresProfile = 'proxy' | 'lt' | 'standard' | 'hq' | '4444'
export type QualityPreset = 'best' | 'high' | 'medium' | 'low'
export type EncoderSpeed = 'fast' | 'balanced' | 'quality'

export interface ExportRange {
  /** Timeline µs, inclusive. */
  start: number
  /** Timeline µs, exclusive. */
  end: number
}

export interface ExportSettings {
  format: ExportFormat
  /** Video formats only. MP4: h264/hevc. MOV: h264/hevc/prores. WebM: vp9. */
  videoCodec: VideoCodec
  /** Prefer the hardware (VideoToolbox) encoder when the Mac has one. Falls back to software. */
  hardware: boolean
  /** Output size in pixels (even numbers for 4:2:0 codecs; fixed up by `normalizeSettings`). */
  width: number
  height: number
  fps: number
  /** 'quality' = constant quality (CRF / -q:v), 'bitrate' = target bitrate. */
  rateControl: 'quality' | 'bitrate'
  quality: QualityPreset
  /** Target video bitrate (kbit/s) when rateControl is 'bitrate'. */
  videoBitrateKbps: number
  encoderSpeed: EncoderSpeed
  proresProfile: ProresProfile
  includeAudio: boolean
  audioCodec: AudioCodec
  audioBitrateKbps: number
  sampleRate: number
  channels: 1 | 2
  /** WAV / PCM sample size. */
  bitDepth: 16 | 24
  /** PNG/JPG: one frame at `range.start`, or every frame of the range as a numbered sequence. */
  frameMode: 'single' | 'sequence'
  /** JPG quality 1..100. */
  jpgQuality: number
  range: ExportRange
  /** Absolute output file path, chosen by the user in a save dialog. */
  outputPath: string
  /**
   * Master loudness target (integrated LUFS) for the whole exported mix, with
   * a -1 dBTP true-peak ceiling (AU-057). Null/absent = off (the mix as heard).
   */
  loudnessTarget?: number | null
  /**
   * Keep transparency (no canvas background): PNG (RGBA), MOV ProRes 4444 (yuva444p10le),
   * WebM VP9 (yuva420p). Ignored (dropped by `normalizeSettings`) for other formats.
   */
  alpha?: boolean
  /** GIF: times to play (0 = loop forever, 1 = once, n = n times). Default 0. */
  gifLoop?: number
  /** GIF: palette dithering. Default 'sierra'. */
  gifDither?: GifDither
  /**
   * The project's cover (JPEG in the export cache, written by main `export:writeCover`):
   * embedded as the MP4's attached picture (thumbnail) and/or saved as a sidecar.
   */
  coverImagePath?: string
  /** Also save the cover next to the video as `<name>-cover.jpg` (MP4 / MOV / WebM). */
  coverSidecar?: boolean
  /**
   * TX-053: captions as a switchable subtitle stream (SRT text, times relative
   * to the range start). MP4/MOV get mov_text, WebM gets WebVTT. Whether the
   * captions are also burned in is decided by the renderer (it hides the caption
   * track in the exported project for "soft only").
   */
  softSubtitles?: string
  /** Language tag of the subtitle stream (ISO 639-2, e.g. "eng"). */
  softSubtitlesLanguage?: string
  /** Set by main: the file the subtitle text was written to. Never from the renderer. */
  subtitlePath?: string
  /** Title metadata (MP4 / MOV / M4A / WebM; EX-025). */
  title?: string
  /** Chapters (MP4 / MOV; EX-025): start times relative to the range start (µs), sorted, first at 0. */
  chapters?: ExportChapter[]
  /** EX-011: also write the mix as a separate audio file next to the video (same range, same name). */
  companionAudio?: CompanionAudioFormat | null
  /** Main only (set by the export manager, never by the renderer): ffmetadata file with the chapters. */
  metadataFile?: string
}

export interface ExportChapter {
  /** µs from the start of the exported range. */
  time: number
  title: string
}

export type CompanionAudioFormat = 'wav' | 'mp3' | 'm4a'
export const MAX_CHAPTERS = 256

/** Formats that store chapters. */
export function supportsChapters(format: ExportFormat): boolean {
  return format === 'mp4' || format === 'mov'
}

/** Clean chapters for a range length: finite, inside the range, sorted, unique times, first at 0, titles trimmed. */
export function sanitizeChapters(list: unknown, rangeLength: number): ExportChapter[] {
  if (!Array.isArray(list)) return []
  const out: ExportChapter[] = []
  for (const c of list) {
    const t = Math.round(Number((c as ExportChapter)?.time))
    if (!Number.isFinite(t) || t < 0 || t >= rangeLength) continue
    const title = String((c as ExportChapter)?.title ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 100)
    out.push({ time: t, title })
  }
  out.sort((a, b) => a.time - b.time)
  const uniq = out.filter((c, i) => i === 0 || c.time - out[i - 1].time >= 1000)
  if (uniq.length && uniq[0].time > 0) uniq.unshift({ time: 0, title: 'Intro' })
  return uniq.slice(0, MAX_CHAPTERS).map((c, i) => ({ ...c, title: c.title || `Chapter ${i + 1}` }))
}

/** FFmetadata text (title + chapters, ms timebase), escaped as FFmpeg expects. */
export function ffmetadataText(title: string | undefined, chapters: readonly ExportChapter[], rangeLength: number): string {
  const esc = (v: string) => v.replace(/[=;#\\\n]/g, (m) => '\\' + m)
  const lines = [';FFMETADATA1']
  if (title) lines.push(`title=${esc(title)}`)
  chapters.forEach((c, i) => {
    const end = i + 1 < chapters.length ? chapters[i + 1].time : rangeLength
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${Math.round(c.time / 1000)}`, `END=${Math.max(Math.round(c.time / 1000) + 1, Math.round(end / 1000))}`, `title=${esc(c.title)}`)
  })
  return lines.join('\n') + '\n'
}

/** Name of the companion audio file for a video output (same folder and name, audio extension). */
export function companionAudioPath(videoPath: string, format: CompanionAudioFormat): string {
  return videoPath.replace(/\.[^./\\]+$/, '') + '.' + format
}

/** Approximate bits per pixel per frame for constant-quality software encodes of typical footage (EX-020). */
const BPP: Record<VideoCodec, Record<QualityPreset, number>> = {
  h264: { best: 0.2, high: 0.12, medium: 0.06, low: 0.03 },
  hevc: { best: 0.12, high: 0.07, medium: 0.035, low: 0.018 },
  av1: { best: 0.1, high: 0.055, medium: 0.03, low: 0.015 },
  vp9: { best: 0.12, high: 0.07, medium: 0.035, low: 0.018 },
  prores: { best: 0, high: 0, medium: 0, low: 0 }
}
/** ProRes target data rates in Mbit/s at 1080p30 (Apple's white paper), scaled by pixels × fps. */
const PRORES_MBPS: Record<ProresProfile, number> = { proxy: 45, lt: 102, standard: 147, hq: 220, '4444': 330 }

/**
 * Estimated output size in bytes (EX-020): bitrate mode = bitrate × length;
 * quality mode = bits-per-pixel table × pixels × fps × length (labelled ≈ in
 * the UI; within ~2× on ordinary footage). Audio-only formats from their rate.
 */
export function estimateSizeBytes(s: ExportSettings): number | null {
  const sec = Math.max(0, (s.range.end - s.range.start) / 1e6)
  const kind = formatKind(s.format)
  if (kind === 'image') return null
  const audioKbps =
    kind === 'audio' || s.includeAudio
      ? s.format === 'wav' || s.audioCodec === 'pcm'
        ? (s.sampleRate * s.channels * (s.bitDepth === 24 ? 24 : 16)) / 1000
        : s.format === 'flac'
          ? (s.sampleRate * s.channels * 16 * 0.6) / 1000
          : s.audioBitrateKbps
      : 0
  if (kind === 'audio') return Math.round((audioKbps * 1000 * sec) / 8)
  if (s.format === 'gif') return Math.round(s.width * s.height * s.fps * sec * 0.08)
  let videoBps: number
  if (s.videoCodec === 'prores') videoBps = PRORES_MBPS[s.proresProfile] * 1e6 * ((s.width * s.height * s.fps) / (1920 * 1080 * 30))
  else if (s.rateControl === 'bitrate') videoBps = s.videoBitrateKbps * 1000
  else videoBps = BPP[s.videoCodec][s.quality] * s.width * s.height * s.fps
  return Math.round(((videoBps + audioKbps * 1000) * sec) / 8)
}

/** Formats that can carry a soft subtitle stream. */
export function supportsSoftSubtitles(format: ExportFormat): boolean {
  return format === 'mp4' || format === 'mov' || format === 'webm'
}

export const MAX_SOFT_SUBTITLE_CHARS = 5 * 1024 * 1024

/** Master loudness presets for export (AU-057). */
export const LOUDNESS_TARGETS: { lufs: number | null; label: string }[] = [
  { lufs: null, label: 'Off (as mixed)' },
  { lufs: -14, label: '-14 LUFS (streaming: YouTube, TikTok, Spotify)' },
  { lufs: -16, label: '-16 LUFS (podcasts, Apple)' },
  { lufs: -23, label: '-23 LUFS (EBU R128 broadcast)' }
]
/** True-peak ceiling applied with a loudness target (dBTP). */
export const LOUDNESS_TRUE_PEAK = -1

export type GifDither = 'sierra' | 'bayer' | 'none'

export type ExportJobState = 'queued' | 'preparing' | 'rendering' | 'finishing' | 'done' | 'failed' | 'cancelled'

export interface ExportJob {
  id: string
  /** Display name (output file name). */
  name: string
  projectName: string
  outputPath: string
  /** Files written (one, or the frames of an image sequence). */
  outputFiles: string[]
  settings: ExportSettings
  /** Human summary, e.g. "MP4 · H.264 (VideoToolbox) · 1920×1080 · 30 fps". */
  summary: string
  state: ExportJobState
  /** 0..1 */
  progress: number
  /** Seconds remaining (null until measurable). */
  etaSec: number | null
  /** Rendered frames per second (null until measurable). */
  renderFps: number | null
  framesDone: number
  framesTotal: number
  /** Encoders actually used (after hardware fallback). */
  videoEncoder?: string
  audioEncoder?: string
  /** Non-fatal notes, e.g. "VideoToolbox unavailable, used libx264". */
  notes: string[]
  createdAt: number
  startedAt?: number
  finishedAt?: number
  fileSize?: number
  error?: string
}

export interface ExportCapabilities {
  platform: string
  arch: string
  /** FFmpeg encoder names available in the bundled binary. */
  encoders: string[]
  /** Hardware encoders that passed a test encode (e.g. h264_videotoolbox). */
  hardware: string[]
}

/** What the export worker window needs to render a job. */
export interface ExportWorkerInit {
  jobId: string
  project: unknown
  settings: ExportSettings
  plan: ExportPlan
}

export interface ExportPlan {
  hasVideo: boolean
  hasAudio: boolean
  /** Output frame times (timeline µs) are `start + frameOffsetUs(i, fps)`. */
  start: number
  frames: number
  fps: number
  /** Exact number of 48 kHz audio sample frames to mix (= video duration). */
  audioFrames: number
  /** Scale from project canvas to the rendered frame. */
  renderScale: number
}

/** Rate the worker mixes audio at (PCM cache rate); FFmpeg resamples to `sampleRate`. */
export const MIX_SAMPLE_RATE = 48_000
/** Audio is mixed and sent in chunks of exactly this many µs (an integer number of 48 kHz samples). */
export const AUDIO_CHUNK_US = 10_000_000

export const EXPORT_FORMATS: { id: ExportFormat; label: string; kind: 'video' | 'audio' | 'image'; ext: string }[] = [
  { id: 'mp4', label: 'MP4', kind: 'video', ext: 'mp4' },
  { id: 'mov', label: 'MOV', kind: 'video', ext: 'mov' },
  { id: 'webm', label: 'WebM', kind: 'video', ext: 'webm' },
  { id: 'mp3', label: 'MP3 (audio only)', kind: 'audio', ext: 'mp3' },
  { id: 'wav', label: 'WAV (audio only)', kind: 'audio', ext: 'wav' },
  { id: 'm4a', label: 'M4A / AAC (audio only)', kind: 'audio', ext: 'm4a' },
  { id: 'flac', label: 'FLAC (audio only, lossless)', kind: 'audio', ext: 'flac' },
  { id: 'png', label: 'PNG image', kind: 'image', ext: 'png' },
  { id: 'jpg', label: 'JPG image', kind: 'image', ext: 'jpg' },
  { id: 'gif', label: 'GIF (animated)', kind: 'video', ext: 'gif' }
]

/** Short-side sizes offered for GIF export (GIFs are small by nature). */
export const GIF_SIZE_PRESETS = [240, 320, 480, 720]
export const GIF_DEFAULT_FPS = 15

/** Formats (and codecs) that can keep an alpha channel. */
export function supportsAlpha(s: Pick<ExportSettings, 'format' | 'videoCodec' | 'proresProfile'>): boolean {
  if (s.format === 'png') return true
  if (s.format === 'webm') return s.videoCodec === 'vp9'
  if (s.format === 'mov') return s.videoCodec === 'prores' && s.proresProfile === '4444'
  return false
}

/** Containers that can carry a cover picture (attached_pic): MP4 only (FFmpeg's MOV muxer drops it). */
export function supportsCover(format: ExportFormat): boolean {
  return format === 'mp4'
}

/** Video formats whose cover can be saved next to the file (`<name>-cover.jpg`). */
export function supportsCoverSidecar(format: ExportFormat): boolean {
  return format === 'mp4' || format === 'mov' || format === 'webm'
}

export function formatKind(f: ExportFormat): 'video' | 'audio' | 'image' {
  return EXPORT_FORMATS.find((x) => x.id === f)?.kind ?? 'video'
}

export function extensionFor(f: ExportFormat): string {
  return EXPORT_FORMATS.find((x) => x.id === f)?.ext ?? f
}

export const VIDEO_CODECS_FOR: Record<'mp4' | 'mov' | 'webm', VideoCodec[]> = {
  mp4: ['h264', 'hevc', 'av1'],
  mov: ['h264', 'hevc', 'prores'],
  webm: ['vp9', 'av1']
}

/** Software AV1 encoders in order of preference (EX-003); AV1 is offered only when FFmpeg has one. */
export const AV1_ENCODERS = ['libsvtav1', 'libaom-av1'] as const
export function av1Encoder(encoders: readonly string[]): string | null {
  return AV1_ENCODERS.find((e) => encoders.includes(e)) ?? null
}
/** Codecs the dialog offers for a container, given the bundled FFmpeg's encoders. */
export function videoCodecsFor(format: 'mp4' | 'mov' | 'webm', encoders: readonly string[] | null): VideoCodec[] {
  return VIDEO_CODECS_FOR[format].filter((c) => c !== 'av1' || (encoders !== null && av1Encoder(encoders) !== null))
}

export const AUDIO_CODECS_FOR: Record<'mp4' | 'mov' | 'webm', AudioCodec[]> = {
  mp4: ['aac'],
  mov: ['aac', 'pcm'],
  webm: ['opus']
}

export const CODEC_LABELS: Record<VideoCodec | AudioCodec, string> = {
  h264: 'H.264',
  hevc: 'HEVC (H.265)',
  prores: 'Apple ProRes',
  vp9: 'VP9',
  av1: 'AV1',
  aac: 'AAC',
  opus: 'Opus',
  pcm: 'PCM (uncompressed)',
  mp3: 'MP3',
  flac: 'FLAC'
}

/** Resolution presets by output height (short side for portrait projects). */
export const RESOLUTION_PRESETS: { id: string; label: string; short: number }[] = [
  { id: '480p', label: '480p', short: 480 },
  { id: '720p', label: '720p HD', short: 720 },
  { id: '1080p', label: '1080p Full HD', short: 1080 },
  { id: '1440p', label: '1440p 2K', short: 1440 },
  { id: '2160p', label: '2160p 4K', short: 2160 }
]

export const FPS_PRESETS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]
export const SAMPLE_RATES = [44_100, 48_000, 96_000]

/**
 * Snap a measured frame rate to the standard rate it was recorded at: phones
 * and screen recorders write variable frame rate, so a "60 fps" clip probes as
 * 59.1–59.97 fps. Rates within 3% of a preset snap to the nearest preset
 * (59.6 → 59.94, 29.8 → 29.97); anything else is kept, rounded to 0.001.
 */
export function snapFps(fps: number): number {
  if (!(fps > 0)) return 30
  let best = FPS_PRESETS[0]
  for (const f of FPS_PRESETS) if (Math.abs(f - fps) < Math.abs(best - fps)) best = f
  return Math.abs(best - fps) / best <= 0.03 ? best : Math.round(fps * 1000) / 1000
}

interface FootageLike {
  clips: Record<string, { type: string; enabled?: boolean; mediaId?: string }>
  media: Record<string, { fps?: number; hasVideo?: boolean }>
}

/**
 * Highest frame rate of the video footage on the timeline (snapped with
 * `snapFps`), or of all imported video when the timeline has none; null with
 * no video at all. "Match source" in export and project settings uses it.
 */
export function footageFps(project: FootageLike): number | null {
  const rates = (ids: (string | undefined)[]) =>
    ids.map((id) => (id ? project.media[id]?.fps : undefined)).filter((f): f is number => !!f && f > 0)
  let r = rates(Object.values(project.clips).filter((c) => c.type === 'video' && c.enabled !== false).map((c) => c.mediaId))
  if (!r.length) r = rates(Object.keys(project.media).filter((id) => project.media[id].hasVideo))
  return r.length ? snapFps(Math.max(...r)) : null
}

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2))

/** Output size for a preset: short side = `short`, long side keeps the project aspect ratio. */
export function sizeForPreset(projectWidth: number, projectHeight: number, short: number): { width: number; height: number } {
  const portrait = projectHeight > projectWidth
  const aspect = projectWidth / projectHeight
  if (portrait) return { width: even(short), height: even(short / aspect) }
  return { width: even(short * aspect), height: even(short) }
}

/** FFmpeg rational for a frame rate (NTSC rates become exact fractions). */
export function fpsRational(fps: number): string {
  const ntsc: Record<string, string> = { '23.976': '24000/1001', '29.97': '30000/1001', '59.94': '60000/1001', '119.88': '120000/1001' }
  const key = String(Math.round(fps * 1000) / 1000)
  if (ntsc[key]) return ntsc[key]
  if (Number.isInteger(fps)) return `${fps}/1`
  return `${Math.round(fps * 1000)}/1000`
}

/** Exact frame rate as a number (29.97 → 30000/1001). */
export function exactFps(fps: number): number {
  const [n, d] = fpsRational(fps).split('/').map(Number)
  return n / d
}

/** Timeline offset (µs) of output frame `i`. */
export function frameOffsetUs(i: number, fps: number): number {
  return Math.round((i * 1e6) / exactFps(fps))
}

/** Number of output frames covering [start, end). */
export function frameCountFor(range: ExportRange, fps: number): number {
  const n = Math.ceil(((range.end - range.start) * exactFps(fps)) / 1e6 - 1e-6)
  return Math.max(1, n)
}

export function buildPlan(settings: ExportSettings, projectWidth: number, projectHeight: number): ExportPlan {
  const kind = formatKind(settings.format)
  const fps = settings.fps
  let frames = kind === 'image' && settings.frameMode === 'single' ? 1 : frameCountFor(settings.range, fps)
  const hasVideo = kind !== 'audio'
  const hasAudio = kind === 'audio' || (kind === 'video' && settings.includeAudio)
  if (kind === 'audio') frames = 0
  const durationUs = kind === 'audio' ? settings.range.end - settings.range.start : (frames * 1e6) / exactFps(fps)
  const audioFrames = hasAudio ? Math.max(1, Math.round((durationUs * MIX_SAMPLE_RATE) / 1e6)) : 0
  const renderScale = Math.min(settings.width / projectWidth, settings.height / projectHeight)
  return { hasVideo, hasAudio, start: settings.range.start, frames, fps, audioFrames, renderScale }
}

/** Fix up a settings object (codec valid for container, even sizes, clamps). */
export function normalizeSettings(s: ExportSettings): ExportSettings {
  const out: ExportSettings = { ...s, range: { ...s.range } }
  if (out.format === 'mp4' || out.format === 'mov' || out.format === 'webm') {
    if (!VIDEO_CODECS_FOR[out.format].includes(out.videoCodec)) out.videoCodec = VIDEO_CODECS_FOR[out.format][0]
    if (!AUDIO_CODECS_FOR[out.format].includes(out.audioCodec)) out.audioCodec = AUDIO_CODECS_FOR[out.format][0]
  }
  if (out.format === 'gif') {
    out.includeAudio = false
    out.hardware = false
    const loop = Math.round(Number(out.gifLoop ?? 0))
    out.gifLoop = Number.isFinite(loop) ? Math.min(65535, Math.max(0, loop)) : 0
    if (out.gifDither !== 'bayer' && out.gifDither !== 'none') out.gifDither = 'sierra'
  }
  out.alpha = !!out.alpha && supportsAlpha(out)
  if (!supportsCoverSidecar(out.format)) out.coverSidecar = false
  if (!supportsCover(out.format) && !out.coverSidecar) delete out.coverImagePath
  delete out.subtitlePath
  if (typeof out.softSubtitles !== 'string' || !out.softSubtitles.trim() || !supportsSoftSubtitles(out.format) || out.softSubtitles.length > MAX_SOFT_SUBTITLE_CHARS) delete out.softSubtitles
  if (!out.softSubtitles || typeof out.softSubtitlesLanguage !== 'string' || !/^[a-z]{3}$/.test(out.softSubtitlesLanguage)) delete out.softSubtitlesLanguage
  if (out.format === 'mp3') out.audioCodec = 'mp3'
  if (out.format === 'wav') out.audioCodec = 'pcm'
  if (out.format === 'm4a') out.audioCodec = 'aac'
  if (out.format === 'flac') out.audioCodec = 'flac'
  if (out.loudnessTarget != null && !(Number.isFinite(out.loudnessTarget) && out.loudnessTarget >= -40 && out.loudnessTarget <= -5)) out.loudnessTarget = null
  const evenNeeded = out.format !== 'png' && out.format !== 'jpg' && out.format !== 'gif'
  out.width = Math.round(out.width)
  out.height = Math.round(out.height)
  if (evenNeeded) {
    out.width = even(out.width)
    out.height = even(out.height)
  }
  out.jpgQuality = Math.min(100, Math.max(1, Math.round(out.jpgQuality)))
  out.audioBitrateKbps = Math.min(512, Math.max(32, Math.round(out.audioBitrateKbps)))
  out.videoBitrateKbps = Math.min(400_000, Math.max(100, Math.round(out.videoBitrateKbps)))
  if (out.chapters !== undefined) {
    const chapters = supportsChapters(out.format) ? sanitizeChapters(out.chapters, (out.range?.end ?? 0) - (out.range?.start ?? 0)) : []
    if (chapters.length) out.chapters = chapters
    else delete out.chapters
  }
  if (out.title !== undefined) {
    const t = typeof out.title === 'string' ? out.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 200) : ''
    if (t && formatKind(out.format) !== 'image' && out.format !== 'gif') out.title = t
    else delete out.title
  }
  if (out.companionAudio != null && !(formatKind(out.format) === 'video' && out.format !== 'gif' && ['wav', 'mp3', 'm4a'].includes(out.companionAudio))) out.companionAudio = null
  return out
}

/** Returns a list of problems (empty = valid). */
export function validateExportSettings(s: ExportSettings): string[] {
  const errs: string[] = []
  if (!EXPORT_FORMATS.some((f) => f.id === s.format)) errs.push(`Unknown format "${String(s.format)}"`)
  const kind = formatKind(s.format)
  if (kind !== 'audio') {
    if (!Number.isFinite(s.width) || !Number.isFinite(s.height) || s.width < 16 || s.height < 16) errs.push('Resolution must be at least 16×16')
    if (s.width > 8192 || s.height > 8192) errs.push('Resolution can be at most 8192×8192')
    if (!Number.isFinite(s.fps) || s.fps < 1 || s.fps > 240) errs.push('Frame rate must be between 1 and 240')
  }
  if (kind !== 'image' && ![8000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000].includes(s.sampleRate)) errs.push('Unsupported sample rate')
  if (s.channels !== 1 && s.channels !== 2) errs.push('Channels must be mono or stereo')
  if (!Number.isFinite(s.range?.start) || !Number.isFinite(s.range?.end) || s.range.start < 0 || s.range.end <= s.range.start) errs.push('Export range is empty')
  if (typeof s.outputPath !== 'string' || !s.outputPath) errs.push('Choose where to save the export')
  if (s.loudnessTarget != null && !(typeof s.loudnessTarget === 'number' && s.loudnessTarget >= -40 && s.loudnessTarget <= -5)) errs.push('Loudness target must be between -40 and -5 LUFS')
  return errs
}

export function defaultExportSettings(project: { settings: { width: number; height: number; fps: number; sampleRate: number } }, range: ExportRange): ExportSettings {
  const { width, height, fps, sampleRate } = project.settings
  return {
    format: 'mp4',
    videoCodec: 'h264',
    hardware: true,
    width: even(width),
    height: even(height),
    fps,
    rateControl: 'quality',
    quality: 'high',
    videoBitrateKbps: 12_000,
    encoderSpeed: 'balanced',
    proresProfile: 'hq',
    includeAudio: true,
    audioCodec: 'aac',
    audioBitrateKbps: 256,
    sampleRate: SAMPLE_RATES.includes(sampleRate) ? sampleRate : 48_000,
    channels: 2,
    bitDepth: 16,
    frameMode: 'single',
    jpgQuality: 92,
    range,
    outputPath: ''
  }
}

/** Seconds → "1:05" / "1:02:03". */
export function formatEta(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec)) return '—'
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}
