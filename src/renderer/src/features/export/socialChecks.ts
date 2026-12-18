/**
 * Upload checks for the Instagram Reels / TikTok export presets: is the file
 * the platform will get full screen, in range (frame rate, length, size,
 * codec), and are the captions burned in and clear of the app's buttons?
 * Pure; the export dialog shows the list and offers the caption fix.
 */
import type { ExportSettings } from '@shared/export'
import { socialTarget, type SocialPlatform } from '@shared/exportPresets'
import type { Id, Project, TextClip } from '@core/model/types'
import { clipEnd, clipsOnTrack } from '@core/model/queries'
import { SAFE_AREAS, safeCaptionY, setCaptionTrackPosition } from '@core/text/captionTools'
import { subtitleTracks } from '@core/text/subtitles'
import type { CaptionExportMode } from '@core/text/softSubtitles'

export interface SocialCheck {
  id: 'size' | 'format' | 'fps' | 'bitrate' | 'length' | 'filesize' | 'audio' | 'captions'
  level: 'ok' | 'info' | 'warn' | 'error'
  text: string
  /** The caption check can be fixed in one click (`fitCaptionsForPlatform`). */
  fix?: 'fit-captions'
}

const MAX_REELS_KBPS = 25_000

/** Where a project-canvas point lands in the output frame (the exporter letterboxes when the aspect differs). */
function outputMap(project: Project, s: { width: number; height: number }) {
  const pw = project.settings.width
  const ph = project.settings.height
  const scale = Math.min(s.width / pw, s.height / ph)
  const offX = (s.width - pw * scale) / 2
  const offY = (s.height - ph * scale) / 2
  return {
    toOut: (x: number, y: number) => ({ x: (offX + x * pw * scale) / s.width, y: (offY + y * ph * scale) / s.height }),
    yToProject: (y: number) => Math.min(1, Math.max(0, (y * s.height - offY) / (ph * scale)))
  }
}

/** Visible subtitle tracks with captions inside the range. */
function captionTracksInRange(p: Project, range: { start: number; end: number }): { trackId: Id; clips: TextClip[] }[] {
  const out: { trackId: Id; clips: TextClip[] }[] = []
  for (const t of subtitleTracks(p)) {
    if (t.hidden) continue
    const clips = clipsOnTrack(p, t.id).filter((c): c is TextClip => c.type === 'text' && c.enabled && c.start < range.end && clipEnd(c) > range.start)
    if (clips.length) out.push({ trackId: t.id, clips })
  }
  return out
}

/**
 * Captions (by cue centre, keyframed positions included) that sit under the
 * platform's buttons and caption overlay in the output frame.
 */
export function captionsOutsideSafeArea(p: Project, s: Pick<ExportSettings, 'width' | 'height' | 'range'>, platform: SocialPlatform): TextClip[] {
  const target = socialTarget(platform)
  const area = SAFE_AREAS.find((a) => a.id === target?.safeAreaId)
  if (!area) return []
  const map = outputMap(p, s)
  const bad: TextClip[] = []
  for (const { clips } of captionTracksInRange(p, s.range)) {
    for (const c of clips) {
      const xs = [c.visual.transform.x, ...(c.keyframes['visual.transform.x'] ?? []).map((k) => k.value)]
      const ys = [c.visual.transform.y, ...(c.keyframes['visual.transform.y'] ?? []).map((k) => k.value)]
      const out = xs.flatMap((x) => ys.map((y) => map.toOut(x, y)))
      if (out.some((o) => o.y > 1 - area.bottom || o.y < area.top || o.x < area.left || o.x > 1 - area.right)) bad.push(c)
    }
  }
  return bad
}

/**
 * Move every caption track that has captions in the range to just above the
 * bottom of the platform's safe area (centred). Returns how many captions moved.
 * Use inside editorStore.apply.
 */
export function fitCaptionsForPlatform(p: Project, s: Pick<ExportSettings, 'width' | 'height' | 'range'>, platform: SocialPlatform): number {
  const target = socialTarget(platform)
  if (!target) return 0
  const y = outputMap(p, s).yToProject(safeCaptionY(target.safeAreaId))
  let n = 0
  for (const { trackId } of captionTracksInRange(p, s.range)) n += setCaptionTrackPosition(p, trackId, { x: 0.5, y })
  return n
}

const ratio = (w: number, h: number) => w / h
const near = (a: number, b: number) => Math.abs(a - b) < 0.01
const mins = (sec: number) => (sec % 60 === 0 ? `${sec / 60} minutes` : `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`)
const length = (sec: number) => (sec < 60 ? `${Math.round(sec * 10) / 10} s` : `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`)

/** Everything worth knowing before uploading this export to the platform. Errors mean the platform will refuse the file. */
export function socialChecks(
  p: Project,
  s: ExportSettings,
  platform: SocialPlatform,
  opts: { captionMode: CaptionExportMode; estimatedBytes: number | null }
): SocialCheck[] {
  const target = socialTarget(platform)!
  const checks: SocialCheck[] = []
  const pw = p.settings.width
  const ph = p.settings.height

  // Size / aspect.
  if (!near(ratio(s.width, s.height), 9 / 16)) {
    checks.push({ id: 'size', level: 'warn', text: `${s.width}×${s.height} is not 9:16, so ${target.name} will not show it full screen` })
  } else if (!near(ratio(pw, ph), 9 / 16)) {
    checks.push({ id: 'size', level: 'warn', text: `The project is ${pw}×${ph}, so the video gets black bars. Set the canvas to 9:16 (or use Auto reframe) to fill the screen` })
  } else if (s.width < 1080) {
    checks.push({ id: 'size', level: 'warn', text: `${s.width}×${s.height} is below 1080×1920 and will look soft` })
  } else {
    checks.push({ id: 'size', level: 'ok', text: `${s.width}×${s.height}, 9:16 full screen` })
  }

  // Container / codec.
  const okFormat = (s.format === 'mp4' || s.format === 'mov') && (s.videoCodec === 'h264' || s.videoCodec === 'hevc')
  checks.push(
    okFormat
      ? { id: 'format', level: 'ok', text: `${s.format.toUpperCase()}, ${s.videoCodec === 'h264' ? 'H.264' : 'HEVC'}` }
      : { id: 'format', level: 'error', text: `${target.name} needs an MP4 or MOV with H.264 or HEVC video` }
  )

  // Frame rate.
  checks.push(
    s.fps >= 23 && s.fps <= 60.01
      ? { id: 'fps', level: 'ok', text: `${s.fps} fps` }
      : { id: 'fps', level: 'error', text: `${s.fps} fps: ${target.name} takes 23 to 60 fps` }
  )

  // Bitrate.
  if (s.rateControl === 'bitrate') {
    const mbps = Math.round(s.videoBitrateKbps / 100) / 10
    if (platform === 'reels' && s.videoBitrateKbps > MAX_REELS_KBPS) checks.push({ id: 'bitrate', level: 'warn', text: `${mbps} Mbit/s is above the 25 Mbit/s Reels takes, so Instagram will compress it harder` })
    else if (s.videoBitrateKbps < 6_000) checks.push({ id: 'bitrate', level: 'warn', text: `${mbps} Mbit/s is low for 1080p and will look blocky after the platform re-encodes it` })
    else checks.push({ id: 'bitrate', level: 'ok', text: `${mbps} Mbit/s video` })
  } else {
    checks.push({ id: 'bitrate', level: 'info', text: 'Constant quality: the bitrate is not capped' })
  }

  // Length.
  const sec = Math.max(0, (s.range.end - s.range.start) / 1e6)
  if (sec > target.maxSeconds) checks.push({ id: 'length', level: 'error', text: `${length(sec)} is longer than the ${mins(target.maxSeconds)} ${target.name} takes` })
  else if (platform === 'reels' && sec < 3) checks.push({ id: 'length', level: 'error', text: `${length(sec)} is shorter than the 3 seconds a Reel needs` })
  else if (sec > target.longSeconds) checks.push({ id: 'length', level: 'warn', text: `${length(sec)}. ${target.longNote}` })
  else checks.push({ id: 'length', level: 'ok', text: `${length(sec)} long` })

  // File size.
  if (opts.estimatedBytes != null && opts.estimatedBytes > target.maxBytes) checks.push({ id: 'filesize', level: 'error', text: `About ${(opts.estimatedBytes / 1024 ** 3).toFixed(1)} GB, over the 4 GB ${target.name} takes. Lower the bitrate or shorten the range` })

  // Audio.
  if (!s.includeAudio) checks.push({ id: 'audio', level: 'warn', text: 'No sound: audio is turned off' })
  else checks.push({ id: 'audio', level: 'ok', text: `AAC ${s.audioBitrateKbps} kbit/s${s.loudnessTarget != null ? `, ${s.loudnessTarget} LUFS` : ''}` })

  // Captions.
  const tracks = captionTracksInRange(p, s.range)
  if (!tracks.length) {
    checks.push({ id: 'captions', level: 'info', text: 'No captions. Most people scroll with the sound off: AI › Auto captions adds them' })
  } else if (opts.captionMode === 'soft') {
    checks.push({ id: 'captions', level: 'warn', text: `${target.name} ignores subtitle tracks, so the captions will not show. Burn them in` })
  } else {
    const bad = captionsOutsideSafeArea(p, s, platform)
    checks.push(
      bad.length
        ? { id: 'captions', level: 'warn', text: `${bad.length} caption${bad.length === 1 ? '' : 's'} would sit under the ${target.name} buttons or caption`, fix: 'fit-captions' }
        : { id: 'captions', level: 'ok', text: 'Captions burned in, clear of the app buttons' }
    )
  }
  return checks
}
