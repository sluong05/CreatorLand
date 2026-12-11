/**
 * Phone export. The frames and the mix come from the SAME code the Mac
 * exporter uses (createExportRenderer / mixAudioOffline, ARCHITECTURE §5.1), so
 * the phone's export looks and sounds like its preview and like the Mac app.
 * Encoding: WebCodecs (VideoToolbox hardware on iPhone) via mediabunny, which
 * also writes the MP4. On iOS the file is streamed to the app's Documents in
 * chunks and then saved to Photos; in a browser it is returned as bytes.
 */
import {
  AudioBufferSource,
  BufferTarget,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  VideoSample,
  VideoSampleSource,
  type StreamTargetChunk,
  type Target
} from 'mediabunny'
import { projectDuration } from '@core/model/queries'
import type { Project } from '@core/model/types'
import { createExportRenderer } from '@renderer/features/preview/render/frameRenderer'
import { mixAudioOffline } from '@renderer/features/audio/audioEngine'
import { CLNative, isNativeApp } from './platform/native'

export type ExportResolution = 720 | 1080 | 2160

export interface ExportOptions {
  /** Short side of the output in pixels (never above the project's own size... except 4K, which upscales). */
  resolution: ExportResolution
  fps: number
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

export interface ExportResult {
  /** File path in the app (iOS) — already saved to Photos. */
  path?: string
  /** Browser: the MP4 bytes. */
  bytes?: ArrayBuffer
  width: number
  height: number
  frames: number
  videoCodec: string
  audioCodec: string | null
  seconds: number
}

/** Output size for a project at a resolution: short side = resolution, both sides even. */
export function exportSize(project: Project, resolution: ExportResolution): { width: number; height: number; scale: number } {
  const { width: W, height: H } = project.settings
  const scale = resolution / Math.min(W, H)
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return { width: even(W * scale), height: even(H * scale), scale }
}

const AUDIO_WINDOW_US = 10_000_000

export async function exportProject(project: Project, opts: ExportOptions): Promise<ExportResult> {
  const started = performance.now()
  const duration = projectDuration(project)
  if (duration <= 0) throw new Error('The timeline is empty')
  const fps = opts.fps
  const { width, height, scale } = exportSize(project, opts.resolution)
  const frames = Math.max(1, Math.ceil((duration * fps) / 1e6 - 1e-6))

  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height })
  if (!videoCodec) throw new Error('This device cannot encode video')
  const hasAudio = Object.values(project.clips).some((c) => (c.type === 'video' || c.type === 'audio') && project.media[c.mediaId]?.hasAudio)
  const audioCodec = hasAudio ? await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000 }) : null
  if (hasAudio && !audioCodec) throw new Error('This device cannot encode audio (needs iOS 26 or newer)')

  // Target: stream to a file on iOS, memory in a browser.
  let outPath: string | null = null
  let target: Target
  if (isNativeApp) {
    outPath = (await CLNative.openOutput({ name: `${safeName(project.name)}.mp4` })).path
    const path = outPath
    target = new StreamTarget(
      new WritableStream<StreamTargetChunk>({
        write: (chunk) => CLNative.writeOutput({ path, position: chunk.position, data: toBase64(chunk.data) })
      }),
      { chunked: true, chunkSize: 4 * 1024 * 1024 }
    )
  } else {
    target = new BufferTarget()
  }

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
  const video = new VideoSampleSource({ codec: videoCodec, bitrate: bitrateFor(width, height, fps), keyFrameInterval: 2, latencyMode: 'quality' })
  output.addVideoTrack(video, { frameRate: fps })
  const audio = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: 192_000 }) : null
  if (audio) output.addAudioTrack(audio)
  await output.start()

  const renderer = createExportRenderer(project, scale)
  // The renderer rounds its canvas size; the encoder needs exactly width × height.
  const rw = renderer.canvas.width
  const rh = renderer.canvas.height
  let fit: OffscreenCanvas | null = null
  try {
    let audioDone = 0
    for (let i = 0; i < frames; i++) {
      if (opts.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError')
      const t = Math.round((i * 1e6) / fps)
      // Audio a window ahead of the frames, so the file interleaves.
      while (audio && audioDone < duration && audioDone <= t) {
        const to = Math.min(duration, audioDone + AUDIO_WINDOW_US)
        await audio.add(await mixAudioOffline(project, audioDone, to))
        audioDone = to
      }
      let canvas = await renderer.renderGpu(project, t)
      if (rw !== width || rh !== height) {
        fit ??= new OffscreenCanvas(width, height)
        const c = fit.getContext('2d')!
        c.drawImage(canvas, 0, 0, width, height)
        canvas = fit
      }
      const sample = new VideoSample(canvas, { timestamp: t / 1e6, duration: 1 / fps })
      await video.add(sample, i % Math.round(fps * 2) === 0 ? { keyFrame: true } : undefined)
      sample.close()
      opts.onProgress?.((i + 1) / frames)
    }
    await output.finalize()
  } catch (e) {
    await output.cancel().catch(() => undefined)
    if (outPath) await CLNative.removeFile({ path: outPath }).catch(() => undefined)
    throw e
  } finally {
    renderer.dispose()
  }

  const result: ExportResult = { width, height, frames, videoCodec, audioCodec, seconds: (performance.now() - started) / 1000 }
  if (outPath) {
    await CLNative.closeOutput({ path: outPath })
    await CLNative.saveToPhotos({ path: outPath })
    result.path = outPath
  } else {
    result.bytes = (target as BufferTarget).buffer ?? undefined
  }
  return result
}

/** Roughly what the Mac app's "Recommended" quality uses (bits per pixel per frame ≈ 0.12, 60 fps capped). */
function bitrateFor(w: number, h: number, fps: number): number {
  return Math.round(Math.min(80e6, Math.max(4e6, w * h * Math.min(fps, 60) * 0.12)))
}

function safeName(name: string): string {
  return (name.replace(/[^\w\- ]+/g, '').trim() || 'CreatorLand').slice(0, 60)
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode(...bytes.subarray(i, i + step))
  return btoa(s)
}
