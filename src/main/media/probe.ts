/** Media inspection with ffprobe. */
import { stat } from 'node:fs/promises'
import { orientationRotation } from '../../core/media/exif'
import { imageOrientation } from './orientation'
import { livePhotoCandidates } from '../../core/media/imageSequence'
import type { MediaProbe } from '../../shared/ipc'
import { mediaKindForPath } from '../../shared/mediaFormats'
import { conversionReason } from '../../shared/mediaSupport'
import { runTool } from '../services/ffmpeg'
import { convertHeic, isHeic } from './derived'

interface FfStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  sample_rate?: string
  channels?: number
  duration?: string
  nb_frames?: string
  tags?: Record<string, string>
  side_data_list?: { rotation?: number }[]
  disposition?: { attached_pic?: number }
}

interface FfOutput {
  streams?: FfStream[]
  format?: { duration?: string; format_name?: string }
}

function parseRate(r?: string): number | undefined {
  if (!r) return undefined
  const [n, d] = r.split('/').map(Number)
  if (!n || !d) return undefined
  const v = n / d
  return v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : undefined
}

/** Pure parser, exported for tests. */
export function parseProbe(path: string, json: FfOutput, file: { size: number; mtimeMs: number }): MediaProbe {
  const streams = json.streams ?? []
  // Cover art in audio files shows up as a video stream with attached_pic.
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find((s) => s.codec_type === 'audio')
  const extKind = mediaKindForPath(path)
  const warnings: string[] = []
  let kind = extKind ?? (video ? 'video' : 'audio')
  if (kind === 'video' && !video && audio) kind = 'audio'
  const durationSec = Number(json.format?.duration ?? video?.duration ?? audio?.duration ?? 0)
  const rotationRaw = video?.side_data_list?.find((s) => typeof s.rotation === 'number')?.rotation ?? Number(video?.tags?.rotate ?? 0)
  const rotation = (((Math.round(rotationRaw / 90) * 90) % 360) + 360) % 360
  if (!video && !audio) throw new Error('No audio or video streams found')
  if (kind === 'video' && !video) throw new Error('No video stream found')
  return {
    path,
    kind,
    fileSize: file.size,
    fileMtimeMs: file.mtimeMs,
    duration: kind === 'image' ? 0 : Math.max(0, Math.round((Number.isFinite(durationSec) ? durationSec : 0) * 1_000_000)),
    width: video?.width,
    height: video?.height,
    fps: kind === 'video' ? parseRate(video?.avg_frame_rate) ?? parseRate(video?.r_frame_rate) : undefined,
    hasVideo: !!video,
    hasAudio: !!audio,
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : undefined,
    channels: audio?.channels,
    rotation: rotation || undefined,
    format: json.format?.format_name,
    warnings
  }
}

async function ffprobeJson(path: string): Promise<FfOutput> {
  const out = await runTool('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], {
    timeoutMs: 30_000
  })
  return JSON.parse(out) as FfOutput
}

/**
 * Probe a media file. HEIC/HEIF stills are converted to PNG first (fast, done
 * inline) and probed through the conversion; other formats Chromium can't
 * decode get a `conversionNote` so the caller can queue a background job.
 */
export async function probeMedia(path: string): Promise<MediaProbe> {
  const st = await stat(path)
  if (isHeic(path)) {
    const convertedPath = await convertHeic(path)
    const probe = parseProbe(path, await ffprobeJson(convertedPath), { size: st.size, mtimeMs: st.mtimeMs })
    const motion = await livePhotoMotion(path)
    return { ...probe, kind: 'image', duration: 0, convertedPath, ...(motion ? { livePhotoMotion: motion } : {}), warnings: [...probe.warnings, 'Converted from HEIC to PNG for editing'] }
  }
  let probe = parseProbe(path, await ffprobeJson(path), { size: st.size, mtimeMs: st.mtimeMs })
  if (probe.kind === 'image') {
    // Photos stored sideways with an EXIF Orientation tag (PH-026): ffprobe reports the stored size.
    const o = await imageOrientation(path)
    if (o && o !== 1) probe = { ...probe, orientation: o, rotation: orientationRotation(o) || undefined }
    const motion = await livePhotoMotion(path)
    if (motion) probe = { ...probe, livePhotoMotion: motion }
  }
  const note = conversionReason(probe)
  return note ? { ...probe, conversionNote: note } : probe
}

/** Live Photo (PH-023): the movie saved next to a still (same name, .MOV), or null. */
async function livePhotoMotion(path: string): Promise<string | null> {
  for (const mov of livePhotoCandidates(path)) {
    const s = await stat(mov).catch(() => null)
    if (s?.isFile()) return mov
  }
  return null
}
