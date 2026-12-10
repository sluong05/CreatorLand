/**
 * Which probed media Chromium (the preview) can decode directly, and which
 * needs a local conversion first. Pure; shared by main (import pipeline) and
 * tests.
 */
import { extensionOf } from './mediaFormats'

/** Video codecs Electron's Chromium decodes on macOS (HEVC via VideoToolbox). */
const PLAYABLE_VIDEO = new Set(['h264', 'hevc', 'vp8', 'vp9', 'av1', 'mjpeg', 'png'])
const PLAYABLE_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le', 'pcm_u8', 'pcm_f64le'])
const NEEDS_CONVERT_IMAGE = new Set(['heic', 'heif'])
/**
 * Video containers Chromium can't open (whatever the codec inside): rewrapped
 * into MP4 (copying H.264/HEVC/AV1/VP9 video, else re-encoding to H.264).
 */
export const NEEDS_REMUX_CONTAINER = new Set(['avi', 'mpg', 'mpeg', 'm2v', 'ts', 'm2ts', 'mts', '3gp', '3g2', 'mxf', 'flv', 'wmv', 'asf', 'vob', 'ogv'])
/** Video codecs that can be copied into an MP4 as they are (no re-encode). */
export const MP4_COPYABLE_VIDEO = new Set(['h264', 'hevc', 'av1', 'vp9'])

export interface SupportInput {
  path: string
  kind: 'video' | 'image' | 'audio'
  videoCodec?: string
  audioCodec?: string
  hasVideo: boolean
  hasAudio: boolean
}

/** Reason the file must be converted for preview, or null if it plays as is. */
export function conversionReason(m: SupportInput): string | null {
  const ext = extensionOf(m.path)
  if (m.kind === 'image') return NEEDS_CONVERT_IMAGE.has(ext) ? `${ext.toUpperCase()} images are converted to PNG for editing` : null
  if (m.kind === 'video' && m.hasVideo && m.videoCodec && !PLAYABLE_VIDEO.has(m.videoCodec))
    return `${m.videoCodec.toUpperCase()} video is converted to H.264 for editing`
  if (m.kind === 'video' && m.hasVideo && NEEDS_REMUX_CONTAINER.has(ext))
    return m.videoCodec && MP4_COPYABLE_VIDEO.has(m.videoCodec) ? `${ext.toUpperCase()} files are rewrapped as MP4 for editing` : `${ext.toUpperCase()} video is converted to H.264 for editing`
  if (m.hasAudio && m.audioCodec && !PLAYABLE_AUDIO.has(m.audioCodec))
    return `${m.audioCodec.toUpperCase()} audio is converted for editing`
  return null
}

/** Output extension for a conversion of this kind of media. */
export function conversionExtension(kind: 'video' | 'image' | 'audio'): string {
  return kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'flac'
}
