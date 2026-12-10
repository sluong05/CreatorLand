/**
 * Pure translation of ExportSettings into an FFmpeg argument array.
 *
 * Inputs (when present, in this order):
 *   video: raw RGBA frames on stdin  (-f rawvideo -pix_fmt rgba -s WxH -r FPS -i pipe:0)
 *   audio: raw float32 stereo 48 kHz from a temp file (-f f32le -ar 48000 -ac 2 -i <file>)
 *
 * Encoder choice: VideoToolbox (Apple Silicon hardware) when requested and it
 * passed a test encode, otherwise the software encoder. Unit-tested in
 * tests/main/exportArgs.test.ts.
 */
import {
  av1Encoder,
  CODEC_LABELS,
  fpsRational,
  MIX_SAMPLE_RATE,
  type ExportCapabilities,
  type ExportSettings,
  type QualityPreset
} from '../../shared/export'

export interface EncodeInputs {
  /** Size of the rendered RGBA frames (may be smaller than the output when the aspect differs → letterbox). */
  renderWidth?: number
  renderHeight?: number
  /** Raw f32le stereo 48 kHz audio file, if the export has audio. */
  audioRawPath?: string
  /**
   * Direct render (main/export/direct.ts): FFmpeg decodes the sources itself
   * instead of reading RGBA frames from stdin. Its output is YUV already
   * converted to BT.709 limited range.
   */
  direct?: { inputArgs: string[]; filter: string; outLabel: string; inputCount: number }
  /**
   * GPU export path: already encoded video (Annex B on stdin) from the export worker's
   * WebCodecs encoder (VideoToolbox on a Mac); FFmpeg only muxes it with the audio.
   */
  encoded?: EncodedVideo
}

/** H.264 / HEVC elementary stream made by WebCodecs, and how it was made. */
export interface EncodedVideo {
  codec: 'h264' | 'hevc'
  hardware: boolean
  /** Colour signalling of the YUV the encoder produced (H.273 code points). */
  color: { primaries: number; transfer: number; matrix: number; fullRange: boolean }
}

/** Bitstream filter that writes the colour signalling into the stream's VUI. */
export function colorMetadataBsf(e: EncodedVideo): string {
  const c = e.color
  return `${e.codec === 'h264' ? 'h264' : 'hevc'}_metadata=colour_primaries=${c.primaries}:transfer_characteristics=${c.transfer}:matrix_coefficients=${c.matrix}:video_full_range_flag=${c.fullRange ? 1 : 0}`
}

export interface EncodePlan {
  args: string[]
  videoEncoder?: string
  audioEncoder?: string
  notes: string[]
  /** Short human description. */
  summary: string
}

const X264_CRF: Record<QualityPreset, number> = { best: 15, high: 18, medium: 23, low: 28 }
const X265_CRF: Record<QualityPreset, number> = { best: 18, high: 22, medium: 27, low: 32 }
const VP9_CRF: Record<QualityPreset, number> = { best: 20, high: 28, medium: 34, low: 42 }
/** VideoToolbox constant quality (-q:v 1..100, Apple Silicon). */
const VT_Q: Record<QualityPreset, number> = { best: 85, high: 70, medium: 55, low: 40 }
const X26X_PRESET = { fast: 'veryfast', balanced: 'medium', quality: 'slow' } as const
const VP9_CPU = { fast: 6, balanced: 4, quality: 2 } as const
const AV1_CRF: Record<QualityPreset, number> = { best: 22, high: 30, medium: 36, low: 44 }
const AOM_CPU = { fast: 8, balanced: 6, quality: 4 } as const
const SVT_PRESET = { fast: 10, balanced: 8, quality: 6 } as const
const PRORES_PROFILE = { proxy: 0, lt: 1, standard: 2, hq: 3, '4444': 4 } as const

function has(caps: ExportCapabilities, enc: string): boolean {
  return caps.encoders.includes(enc)
}

/** Pick the video encoder for the settings; notes explain fallbacks. */
export function chooseVideoEncoder(s: ExportSettings, caps: ExportCapabilities): { encoder: string; notes: string[] } {
  const notes: string[] = []
  const hw = (name: string) => s.hardware && caps.hardware.includes(name)
  const software = (name: string, hwName: string): string => {
    if (s.hardware && caps.platform === 'darwin') notes.push(`Hardware encoder ${hwName} unavailable, used ${name}`)
    return name
  }
  switch (s.videoCodec) {
    case 'h264':
      if (hw('h264_videotoolbox')) return { encoder: 'h264_videotoolbox', notes }
      return { encoder: software('libx264', 'h264_videotoolbox'), notes }
    case 'hevc':
      if (hw('hevc_videotoolbox')) return { encoder: 'hevc_videotoolbox', notes }
      return { encoder: software('libx265', 'hevc_videotoolbox'), notes }
    case 'prores':
      if (hw('prores_videotoolbox') && !s.alpha) return { encoder: 'prores_videotoolbox', notes }
      return { encoder: has(caps, 'prores_ks') ? 'prores_ks' : 'prores', notes }
    case 'vp9':
      return { encoder: 'libvpx-vp9', notes }
    case 'av1': {
      const enc = av1Encoder(caps.encoders)
      if (!enc) throw new Error('This FFmpeg build has no AV1 encoder. Choose H.264, HEVC or VP9.')
      return { encoder: enc, notes }
    }
  }
}

function audioEncoderFor(s: ExportSettings): string {
  switch (s.format) {
    case 'mp3':
      return 'libmp3lame'
    case 'wav':
      return s.bitDepth === 24 ? 'pcm_s24le' : 'pcm_s16le'
    case 'm4a':
      return 'aac'
    case 'flac':
      return 'flac'
    case 'webm':
      return 'libopus'
    default:
      if (s.audioCodec === 'pcm') return s.bitDepth === 24 ? 'pcm_s24le' : 'pcm_s16le'
      return 'aac'
  }
}

function videoCodecArgs(s: ExportSettings, encoder: string): { args: string[]; pixFmt: string } {
  const a: string[] = ['-c:v', encoder]
  const bitrate = s.rateControl === 'bitrate'
  const kb = s.videoBitrateKbps
  const vbv = () => ['-b:v', `${kb}k`, '-maxrate', `${Math.round(kb * 1.5)}k`, '-bufsize', `${kb * 2}k`]
  let pixFmt = 'yuv420p'
  switch (encoder) {
    case 'libx264':
      a.push('-preset', X26X_PRESET[s.encoderSpeed], '-profile:v', 'high')
      a.push(...(bitrate ? vbv() : ['-crf', String(X264_CRF[s.quality])]))
      break
    case 'libx265':
      a.push('-preset', X26X_PRESET[s.encoderSpeed], '-x265-params', 'log-level=error')
      a.push(...(bitrate ? vbv() : ['-crf', String(X265_CRF[s.quality])]))
      if (s.format === 'mp4' || s.format === 'mov') a.push('-tag:v', 'hvc1')
      break
    case 'h264_videotoolbox':
    case 'hevc_videotoolbox':
      a.push(...(bitrate ? ['-b:v', `${kb}k`] : ['-q:v', String(VT_Q[s.quality])]))
      if (encoder === 'h264_videotoolbox') a.push('-profile:v', 'high')
      else a.push('-tag:v', 'hvc1')
      // Never silently fall back to a slow software path inside VideoToolbox.
      a.push('-allow_sw', '0')
      break
    case 'libvpx-vp9':
      a.push('-row-mt', '1', '-deadline', 'good', '-cpu-used', String(VP9_CPU[s.encoderSpeed]))
      a.push(...(bitrate ? ['-b:v', `${kb}k`] : ['-crf', String(VP9_CRF[s.quality]), '-b:v', '0']))
      // VP9 alpha: a second (alpha) plane, which libvpx can't do with alt-ref frames.
      if (s.alpha) {
        pixFmt = 'yuva420p'
        a.push('-auto-alt-ref', '0')
      }
      break
    case 'libaom-av1':
      // Software AV1 (EX-003): row multithreading + tiles keep it usable; constant quality like VP9.
      a.push('-cpu-used', String(AOM_CPU[s.encoderSpeed]), '-row-mt', '1', '-tiles', '2x2', '-usage', 'good')
      a.push(...(bitrate ? ['-b:v', `${kb}k`] : ['-crf', String(AV1_CRF[s.quality]), '-b:v', '0']))
      break
    case 'libsvtav1':
      a.push('-preset', String(SVT_PRESET[s.encoderSpeed]))
      a.push(...(bitrate ? ['-b:v', `${kb}k`] : ['-crf', String(AV1_CRF[s.quality])]))
      break
    case 'prores_ks':
    case 'prores':
    case 'prores_videotoolbox': {
      const p = PRORES_PROFILE[s.proresProfile]
      a.push('-profile:v', String(p))
      if (encoder !== 'prores_videotoolbox') a.push('-vendor', 'apl0')
      pixFmt = p === 4 ? (s.alpha ? 'yuva444p10le' : 'yuv444p10le') : 'yuv422p10le'
      if (s.alpha && p === 4 && encoder !== 'prores_videotoolbox') a.push('-alpha_bits', '16')
      break
    }
  }
  return { args: a, pixFmt }
}

function audioCodecArgs(s: ExportSettings, encoder: string): string[] {
  const a = ['-c:a', encoder, '-ar', String(s.sampleRate), '-ac', String(s.channels)]
  // Mono: average L and R (FFmpeg's default downmix lowers the level by 3 dB).
  if (s.channels === 1) a.unshift('-af', 'pan=mono|c0=0.5*c0+0.5*c1')
  if (encoder === 'flac') a.push('-sample_fmt', s.bitDepth === 24 ? 's32' : 's16', ...(s.bitDepth === 24 ? ['-bits_per_raw_sample', '24'] : []), '-compression_level', '5')
  if (encoder === 'aac' || encoder === 'libopus' || encoder === 'libmp3lame') {
    let kb = s.audioBitrateKbps
    if (encoder === 'libmp3lame') kb = Math.min(320, kb)
    a.push('-b:a', `${kb}k`)
  }
  return a
}

const COLOR_TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']

/**
 * Build the complete argument list. `outputPath` is the final file (or the
 * printf-style pattern for an image sequence).
 */
/**
 * Inputs for the summary shown while a job is queued: the audio mix file does not exist yet,
 * so a placeholder stands in for it whenever the export will carry audio.
 */
export function queuedEncodeInputs(plan: { hasVideo: boolean; hasAudio: boolean }, s: Pick<ExportSettings, 'width' | 'height'>): EncodeInputs {
  return {
    ...(plan.hasVideo ? { renderWidth: s.width, renderHeight: s.height } : {}),
    ...(plan.hasAudio ? { audioRawPath: 'pending-audio-mix.f32' } : {})
  }
}

export function buildEncodeArgs(s: ExportSettings, caps: ExportCapabilities, inputs: EncodeInputs, outputPath: string): EncodePlan {
  const args: string[] = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y']
  const notes: string[] = []
  const isImage = s.format === 'png' || s.format === 'jpg'
  const isGif = s.format === 'gif'
  const isAudioOnly = s.format === 'mp3' || s.format === 'wav' || s.format === 'm4a' || s.format === 'flac'
  const fps = fpsRational(s.fps)
  let videoEncoder: string | undefined
  let audioEncoder: string | undefined
  let inputIndex = 0
  let videoIn = -1
  let audioIn = -1

  if (!isAudioOnly) {
    if (!inputs.renderWidth || !inputs.renderHeight) throw new Error('render size required for video export')
    if (inputs.encoded) {
      if (isImage || isGif || s.format === 'webm') throw new Error('encoded video is for MP4 / MOV')
      // `-r` on the input: constant-rate timestamps, whatever timing the encoder wrote in the stream.
      args.push('-f', inputs.encoded.codec, '-framerate', fps, '-r', fps, '-i', 'pipe:0')
      videoIn = inputIndex++
    } else if (inputs.direct) {
      if (isImage || isGif) throw new Error('direct render is for video formats')
      args.push(...inputs.direct.inputArgs)
      videoIn = inputIndex
      inputIndex += inputs.direct.inputCount
    } else {
      args.push('-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${inputs.renderWidth}x${inputs.renderHeight}`, '-r', fps, '-i', 'pipe:0')
      videoIn = inputIndex++
    }
  }
  // Cover picture (MP4/MOV): an extra input mapped as an attached picture after the video.
  let coverIn = -1
  if (s.coverImagePath && s.format === 'mp4' && videoIn >= 0) {
    args.push('-i', s.coverImagePath)
    coverIn = inputIndex++
  }
  if (inputs.audioRawPath && !isImage && !isGif) {
    args.push('-f', 'f32le', '-ar', String(MIX_SAMPLE_RATE), '-ac', '2', '-i', inputs.audioRawPath)
    audioIn = inputIndex++
  }
  // TX-053: soft subtitles (an SRT file written by main) as their own stream.
  let subIn = -1
  if (s.subtitlePath && videoIn >= 0 && (s.format === 'mp4' || s.format === 'mov' || s.format === 'webm')) {
    args.push('-f', 'srt', '-i', s.subtitlePath)
    subIn = inputIndex++
  }
  // Chapters (EX-025): an ffmetadata input written by the manager; its chapters are mapped into MP4 / MOV.
  let metaIn = -1
  if (s.metadataFile && s.chapters?.length && (s.format === 'mp4' || s.format === 'mov')) {
    args.push('-f', 'ffmetadata', '-i', s.metadataFile)
    metaIn = inputIndex++
  }

  if (videoIn >= 0 && inputs.encoded) {
    videoEncoder = `webcodecs_${inputs.encoded.codec}${inputs.encoded.hardware ? '_hw' : ''}`
    args.push('-map', `${videoIn}:v`, '-c:v', 'copy', '-bsf:v', colorMetadataBsf(inputs.encoded))
    if (inputs.encoded.codec === 'hevc') args.push('-tag:v', 'hvc1')
  } else if (videoIn >= 0) {
    const filters: string[] = []
    if (inputs.renderWidth !== s.width || inputs.renderHeight !== s.height) {
      // Aspect differs from the project: letterbox / pillarbox in black, centered.
      filters.push(`pad=${s.width}:${s.height}:(ow-iw)/2:(oh-ih)/2:color=${s.alpha ? 'black@0' : 'black'}`)
    }
    if (inputs.direct) {
      const choice = chooseVideoEncoder(s, caps)
      notes.push(...choice.notes)
      videoEncoder = choice.encoder
      const { args: codecArgs, pixFmt } = videoCodecArgs(s, choice.encoder)
      // Already BT.709 YUV: only pad and change the sample format (no matrix conversion).
      filters.push(`format=${pixFmt}`)
      args.push('-filter_complex', `${inputs.direct.filter};[${inputs.direct.outLabel}]${filters.join(',')}[vout]`, '-map', '[vout]', '-r', fps)
      args.push(...codecArgs, ...COLOR_TAGS)
    } else if (!isGif) args.push('-map', `${videoIn}:v`)
    if (inputs.direct) {
      /* video done above */
    } else if (isImage) {
      if (s.format === 'png') {
        if (filters.length) args.push('-vf', filters.join(','))
        args.push('-c:v', 'png', '-pix_fmt', s.alpha ? 'rgba' : 'rgb24')
        videoEncoder = 'png'
      } else {
        filters.push('scale=out_range=pc:out_color_matrix=bt601', 'format=yuvj444p')
        args.push('-vf', filters.join(','))
        // mjpeg qscale 2 (best) .. 31 (worst) from quality 100..1
        const q = Math.round(2 + ((100 - s.jpgQuality) / 99) * 29)
        args.push('-c:v', 'mjpeg', '-q:v', String(q))
        videoEncoder = 'mjpeg'
      }
      if (s.frameMode === 'single') args.push('-frames:v', '1', '-update', '1')
      else args.push('-start_number', '1')
    } else if (isGif) {
      // One palette for the whole clip (palettegen sees every frame), then dithering into it.
      const dither = s.gifDither === 'bayer' ? 'bayer:bayer_scale=3' : s.gifDither === 'none' ? 'none' : 'sierra2_4a'
      const pre = filters.length ? `${filters.join(',')},` : ''
      args.push('-filter_complex', `[${videoIn}:v]${pre}split[ga][gb];[ga]palettegen=stats_mode=full[gp];[gb][gp]paletteuse=dither=${dither}[gout]`, '-map', '[gout]')
      args.push('-c:v', 'gif', '-loop', String(s.gifLoop ?? 0))
      videoEncoder = 'gif'
    } else {
      const choice = chooseVideoEncoder(s, caps)
      notes.push(...choice.notes)
      videoEncoder = choice.encoder
      const { args: codecArgs, pixFmt } = videoCodecArgs(s, choice.encoder)
      // RGB → YUV with the BT.709 matrix (what Chromium uses to show HD video in the preview).
      filters.push(`scale=out_color_matrix=bt709:out_range=tv:flags=bicubic`, `format=${pixFmt}`)
      args.push('-vf', filters.join(','))
      args.push(...codecArgs, ...COLOR_TAGS)
      // VP9 alpha is stored as side data that FFmpeg's matroska muxer only keeps with this tag.
      if (s.alpha && s.format === 'webm') args.push('-metadata:s:v:0', 'alpha_mode=1')
    }
  }
  if (coverIn >= 0) {
    // Video options so far are for the main picture only: `-c:v x` → `-c:v:0 x` (else they'd hit the cover too).
    for (let i = 0; i < args.length; i++) if (/^-[a-z_:]+:v$/.test(args[i]) && args[i] !== '-map') args[i] = `${args[i]}:0`
    // Second video stream = attached picture (shown by Finder / Quick Look / players as the thumbnail).
    args.push('-map', `${coverIn}:v`, '-c:v:1', 'mjpeg', '-disposition:v:1', 'attached_pic')
  }

  if (audioIn >= 0) {
    audioEncoder = audioEncoderFor(s)
    args.push('-map', `${audioIn}:a`, ...audioCodecArgs(s, audioEncoder))
  }

  if (subIn >= 0) {
    args.push('-map', `${subIn}:s`, '-c:s', s.format === 'webm' ? 'webvtt' : 'mov_text', '-disposition:s:0', 'default')
    if (s.softSubtitlesLanguage) args.push('-metadata:s:s:0', `language=${s.softSubtitlesLanguage}`)
  }
  if (metaIn >= 0) args.push('-map_chapters', String(metaIn))
  if (s.title) args.push('-metadata', `title=${s.title}`)
  if (s.format === 'mp4' || s.format === 'mov' || s.format === 'm4a') args.push('-movflags', '+faststart')
  if (s.format === 'mp4') args.push('-f', 'mp4')
  else if (s.format === 'mov') args.push('-f', 'mov')
  else if (s.format === 'webm') args.push('-f', 'webm')
  else if (s.format === 'mp3') args.push('-f', 'mp3', '-id3v2_version', '3')
  else if (s.format === 'wav') args.push('-f', 'wav')
  else if (s.format === 'm4a') args.push('-f', 'ipod')
  else if (s.format === 'flac') args.push('-f', 'flac')
  else if (s.format === 'gif') args.push('-f', 'gif')
  else args.push('-f', 'image2')
  args.push(outputPath)

  return { args, videoEncoder, audioEncoder, notes, summary: summarize(s, videoEncoder, audioEncoder) }
}

export function encoderLabel(enc: string | undefined): string {
  if (!enc) return ''
  if (enc.endsWith('_videotoolbox')) return 'VideoToolbox'
  if (enc.startsWith('webcodecs_')) return enc.endsWith('_hw') ? 'GPU + hardware encoder' : 'GPU + software encoder'
  return enc
}

export function summarize(s: ExportSettings, videoEncoder?: string, audioEncoder?: string): string {
  const parts = [s.format.toUpperCase()]
  if (s.format === 'mp4' || s.format === 'mov' || s.format === 'webm') {
    parts.push(`${CODEC_LABELS[s.videoCodec]}${videoEncoder ? ` (${encoderLabel(videoEncoder)})` : ''}`)
    parts.push(`${s.width}×${s.height}`, `${Math.round(s.fps * 1000) / 1000} fps`)
    if (s.includeAudio && audioEncoder) parts.push(`${CODEC_LABELS[s.audioCodec]} ${s.sampleRate / 1000} kHz`)
    else parts.push('no audio')
    if (s.alpha) parts.push('alpha')
    if (s.coverImagePath) parts.push('cover')
    if (s.subtitlePath || s.softSubtitles) parts.push('subtitles')
  } else if (s.format === 'png' || s.format === 'jpg') {
    parts.push(`${s.width}×${s.height}`, s.frameMode === 'single' ? 'single frame' : 'image sequence')
    if (s.alpha) parts.push('transparent')
  } else if (s.format === 'gif') {
    parts.push(`${s.width}×${s.height}`, `${Math.round(s.fps * 1000) / 1000} fps`, s.gifLoop ? `plays ${s.gifLoop}×` : 'loops')
  } else {
    parts.push(`${s.sampleRate / 1000} kHz`, s.channels === 2 ? 'stereo' : 'mono')
    if (s.format === 'mp3') parts.push(`${Math.min(320, s.audioBitrateKbps)} kbps`)
    else if (s.format === 'm4a') parts.push(`AAC ${s.audioBitrateKbps} kbps`)
    else parts.push(`${s.bitDepth}-bit`)
  }
  return parts.join(' · ')
}
