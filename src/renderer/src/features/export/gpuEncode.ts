/**
 * GPU export path (the way CapCut-style editors export): every frame is drawn
 * by the normal export renderer on a GPU-backed canvas and handed, without a
 * pixel readback, to the platform's hardware video encoder through WebCodecs
 * (VideoToolbox on a Mac). Only the small encoded stream crosses IPC; main
 * muxes it with the audio (`-c:v copy`, see main/export/ffmpegArgs.ts).
 *
 * Used for timelines the FFmpeg fast path can't do alone (HDR footage, speed
 * changes, animated titles, mostly picture-in-picture / effects): the pixels
 * come from the same compositor as the frame-by-frame export, so the picture
 * matches it; only the encoder differs. Anything unsupported (codec, size,
 * no hardware encoder, an encoder error) returns a reason and the caller uses
 * the frame-by-frame export instead.
 */
import { frameOffsetUs, type ExportSettings, type ExportWorkerInit } from '@shared/export'
import type { Project } from '@core/model/types'
import { api } from '../../platform/api'
import type { createExportRenderer } from '../preview/render/frameRenderer'
import { createChromaPrefilter } from './chromaPrefilter'

/** localStorage switch to never use the GPU export path (diagnostics, A/B tests). */
export const GPU_OFF_KEY = 'creatorland.export.gpuOff'
/**
 * localStorage switch that also allows WebCodecs' SOFTWARE encoder (machines without a
 * hardware encoder, i.e. CI). Off by default: there FFmpeg's libx264 is the better encoder.
 */
export const GPU_SOFTWARE_KEY = 'creatorland.export.gpuSoftware'
/** localStorage switch: also run the chroma pre-filter (chromaPrefilter.ts) before a software encoder (tests). */
export const CHROMA_PREFILTER_KEY = 'creatorland.export.chromaPrefilter'

const flag = (key: string) => {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

/** Bits per pixel per frame for constant-quality presets (the hardware encoders have no CRF here). */
const BPP: Record<ExportSettings['quality'], number> = { best: 0.2, high: 0.12, medium: 0.07, low: 0.04 }
/** Keyframe interval (seconds). */
const GOP_SECONDS = 2
/** Frames queued in the encoder / chunks on their way to main before rendering waits. */
const MAX_ENCODE_QUEUE = 4
const MAX_CHUNKS_IN_FLIGHT = 8

/** WebCodecs colour names → ITU-T H.273 code points (what the bitstream's VUI carries). */
const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 }
const TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 }
const MATRIX: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 }

export interface Signalling {
  primaries: number
  transfer: number
  matrix: number
  fullRange: boolean
}

/**
 * Colour signalling for the encoded stream, from what the encoder reports it produced
 * (Chromium's software H.264 encoder: BT.709 matrix, full range). Missing values default to
 * BT.709 limited range. Checked against exact colours in tests/e2e/gpuexport.e2e.cjs.
 */
export function signallingFor(cs: VideoColorSpaceInit | undefined): Signalling {
  const transfer = TRANSFER[cs?.transfer ?? ''] ?? 1
  return {
    primaries: PRIMARIES[cs?.primaries ?? ''] ?? 1,
    // The canvas holds sRGB-encoded values; the CPU export writes the same values tagged BT.709
    // (what players and the preview assume for SDR video). Tag them the same way so both look alike.
    transfer: transfer === 13 ? 1 : transfer,
    matrix: MATRIX[cs?.matrix ?? ''] ?? 1,
    fullRange: cs?.fullRange ?? false
  }
}

function codecString(s: ExportSettings): string | null {
  const px = s.width * s.height * s.fps
  if (s.videoCodec === 'h264') return px > 3840 * 2160 * 30 ? 'avc1.640034' : px > 1920 * 1080 * 60 ? 'avc1.640033' : 'avc1.64002a' // High 5.2 / 5.1 / 4.2
  if (s.videoCodec === 'hevc') return 'hvc1.1.6.L153.B0' // Main, level 5.1
  return null
}

/** Encoder configuration for these settings, or why the GPU path can't be used. */
export async function gpuEncoderConfig(s: ExportSettings): Promise<{ config: VideoEncoderConfig; hardware: boolean } | { fallback: string }> {
  if (typeof VideoEncoder === 'undefined') return { fallback: 'no WebCodecs encoder' }
  if (s.format !== 'mp4' && s.format !== 'mov') return { fallback: `${s.format.toUpperCase()} output` }
  const codec = codecString(s)
  if (!codec) return { fallback: `${s.videoCodec} codec` }
  if (s.width % 2 || s.height % 2) return { fallback: 'odd frame size' }
  const bitrate = s.rateControl === 'bitrate' ? s.videoBitrateKbps * 1000 : Math.round(BPP[s.quality] * s.width * s.height * s.fps)
  const base: VideoEncoderConfig = {
    codec,
    width: s.width,
    height: s.height,
    framerate: s.fps,
    bitrate,
    bitrateMode: 'variable',
    latencyMode: 'quality',
    ...(s.videoCodec === 'h264' ? { avc: { format: 'annexb' } } : {}),
    // Chromium's HEVC encoder config takes the same option name.
    ...(s.videoCodec === 'hevc' ? ({ hevc: { format: 'annexb' } } as object) : {})
  }
  const tries: ('prefer-hardware' | 'prefer-software')[] = []
  if (s.hardware) tries.push('prefer-hardware')
  if (flag(GPU_SOFTWARE_KEY)) tries.push('prefer-software')
  for (const hardwareAcceleration of tries) {
    const config = { ...base, hardwareAcceleration }
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return { config, hardware: hardwareAcceleration === 'prefer-hardware' }
    } catch {
      /* unsupported */
    }
  }
  return { fallback: s.hardware ? 'no hardware encoder for this codec and size' : 'hardware encoding is off' }
}

let softwareGl: boolean | null = null
/** True when Chromium draws "GPU" canvases with a software rasterizer (SwiftShader: VMs, CI). */
export function softwareGpu(): boolean {
  if (softwareGl == null) {
    try {
      const gl = new OffscreenCanvas(1, 1).getContext('webgl')
      const info = gl?.getExtension('WEBGL_debug_renderer_info')
      const name = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : ''
      softwareGl = !gl || /swiftshader|llvmpipe|software/i.test(name)
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch {
      softwareGl = true
    }
  }
  return softwareGl
}

export function gpuExportEnabled(): boolean {
  return !flag(GPU_OFF_KEY)
}

type Renderer = ReturnType<typeof createExportRenderer>

/**
 * Render and encode the whole export on the GPU. 'done' / 'cancelled', or the reason it
 * stopped; then nothing was kept (main dropped the partial run) and the caller renders frames.
 */
export async function runGpuExport(init: ExportWorkerInit, project: Project, r: Renderer): Promise<'done' | 'cancelled' | { fallback: string }> {
  const w = api.export.worker
  const { plan, settings, jobId } = init
  if (r.canvas.width !== settings.width || r.canvas.height !== settings.height) return { fallback: 'letterboxed output' }
  const cfg = await gpuEncoderConfig(settings)
  if ('fallback' in cfg) return cfg
  const codec = settings.videoCodec === 'hevc' ? 'hevc' : 'h264'
  let failure: string | null = null
  let cancelled = false
  let begun = false
  let lastTs = -1
  let inFlight = 0
  let chain: Promise<boolean> = Promise.resolve(true)
  let wake: (() => void) | null = null
  const poke = () => {
    const f = wake
    wake = null
    f?.()
  }
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (failure || cancelled) return
      // A raw stream is muxed in arrival order at a constant rate: frames must not be reordered.
      if (chunk.timestamp <= lastTs) failure = 'the encoder reorders frames'
      lastTs = chunk.timestamp
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      if (!begun) {
        begun = true
        const color = signallingFor(meta?.decoderConfig?.colorSpace)
        chain = chain.then((ok) => ok && w.encodedBegin(jobId, { codec, hardware: cfg.hardware, width: settings.width, height: settings.height, color }))
      }
      inFlight++
      chain = chain.then(async (ok) => {
        const res = ok && (await w.encodedChunk(jobId, data, 1))
        inFlight--
        if (!res) cancelled = true
        poke()
        return res
      })
      chain.catch(() => undefined)
    },
    error: (e) => {
      failure = `encoder error: ${e.message}`
      poke()
    }
  })
  encoder.addEventListener('dequeue', poke)
  const gop = Math.max(1, Math.round(plan.fps * GOP_SECONDS))
  const cpuCanvas = softwareGpu()
  // Hardware encoders subsample chroma without averaging: average each 2×2 block first.
  const prefilter = cfg.hardware || flag(CHROMA_PREFILTER_KEY) ? createChromaPrefilter(settings.width, settings.height) : null
  try {
    encoder.configure(cfg.config)
    for (let i = 0; i < plan.frames; i++) {
      const t = plan.start + frameOffsetUs(i, plan.fps)
      const canvas = await r.renderGpu(project, t, cpuCanvas)
      if (failure || cancelled) break
      const frame = new VideoFrame(prefilter ? prefilter.apply(canvas) : canvas, { timestamp: frameOffsetUs(i, plan.fps), duration: frameOffsetUs(i + 1, plan.fps) - frameOffsetUs(i, plan.fps) })
      encoder.encode(frame, { keyFrame: i % gop === 0 })
      frame.close()
      while (!failure && !cancelled && (encoder.encodeQueueSize > MAX_ENCODE_QUEUE || inFlight > MAX_CHUNKS_IN_FLIGHT)) {
        await new Promise<void>((res) => {
          wake = res
          setTimeout(poke, 50)
        })
      }
    }
    if (!failure && !cancelled) await encoder.flush()
  } catch (err) {
    failure ??= err instanceof Error ? err.message : String(err)
  } finally {
    if (encoder.state !== 'closed') encoder.close()
    prefilter?.dispose()
  }
  let ok = false
  try {
    ok = await chain
  } catch (err) {
    failure ??= err instanceof Error ? err.message : String(err)
  }
  if (cancelled || (!failure && !ok)) return 'cancelled'
  if (failure) {
    if (begun && !(await w.encodedAbort(jobId))) return 'cancelled'
    return { fallback: failure }
  }
  await w.note(jobId, `GPU export: frames drawn on the GPU and encoded by the ${cfg.hardware ? 'hardware' : 'software'} ${codec === 'hevc' ? 'HEVC' : 'H.264'} encoder${cfg.hardware && !prefilter ? ' (chroma not pre-filtered)' : ''}.`)
  if ((await w.finish(jobId)) === 'restart') return { fallback: 'muxing failed' }
  return 'done'
}
