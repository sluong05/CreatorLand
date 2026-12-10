/**
 * Decoded-audio cache for preview playback and export mixing.
 *
 * Each media file's audio is decoded ONCE with the bundled FFmpeg to raw
 * 48 kHz stereo signed 16-bit little-endian PCM in the app cache
 * (<cache>/pcm/<key>.s16le, key = path + size + mtime), then served to the
 * renderer in small frame ranges over IPC. This lets the Web Audio engine
 * stream arbitrarily long files sample-accurately (and play them reversed or
 * at any speed) without holding whole files in memory, and decodes every
 * container FFmpeg supports, not only those Chromium can.
 *
 * Originals are only read. Concurrent requests for the same file share one job.
 */
import { open, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { cacheSubdir } from '../services/appPaths'
import { hasFilter, runTool, spawnFfmpeg } from '../services/ffmpeg'
import { normalizeVoiceEffect, voiceChain, voiceEffectKey } from '../../core/audio/voiceEffects'
import type { VoiceEffect } from '../../core/model/types'
import { timedAudioFilter } from './audioTiming'
import { cacheKey } from './cache'

export const PCM_SAMPLE_RATE = 48000
export const PCM_CHANNELS = 2
export const PCM_BYTES_PER_FRAME = PCM_CHANNELS * 2
/** Max frames per read (~5.5 s) to bound IPC message size. */
export const PCM_MAX_READ_FRAMES = 262144

export interface PcmInfo {
  sampleRate: number
  channels: number
  /** Total decoded frames. */
  frames: number
}

/** Optional processing baked into the decoded PCM (cached separately per setting). */
export interface PcmProcessing {
  /** FFmpeg afftdn noise reduction, strength 0..1 (null/undefined = off). */
  denoise?: number | null
  /** Voice enhance amount 0..1, applied after denoise (null/undefined = off). */
  enhance?: number | null
  /** Voice changer effect, applied last (null/undefined = off). */
  voice?: VoiceEffect | null
  /** Neural speech enhancement (DeepFilterNet 3) strength 0..1, applied first (null/undefined = off). */
  neural?: number | null
  /** Vocal isolation ('vocals') or vocal removal ('music') with Spleeter, before everything else (AU-020). */
  stem?: 'vocals' | 'music' | null
}

/**
 * Neural speech enhancement of a decoded PCM file into another of the same
 * format and length (registered by main/ai/ipc.ts; runs in the AI worker).
 */
export interface NeuralEnhancer {
  /** True when the model is installed. */
  available(): Promise<boolean>
  run(input: string, output: string, strength: number, frames: number, label: string): Promise<void>
}

let neuralEnhancer: NeuralEnhancer | null = null

export function setNeuralEnhancer(e: NeuralEnhancer | null): void {
  neuralEnhancer = e
}

/** Vocal isolation / removal of a decoded PCM file into another of the same format and length (AU-020). */
export interface StemSeparator {
  /** True when the model is installed. */
  available(): Promise<boolean>
  run(input: string, output: string, stem: 'vocals' | 'music', frames: number, label: string): Promise<void>
}

let stemSeparator: StemSeparator | null = null

export function setStemSeparator(s: StemSeparator | null): void {
  stemSeparator = s
}

const jobs = new Map<string, Promise<{ file: string; info: PcmInfo }>>()

/** Normalized processing: strength rounded to 1% so cache keys are stable. */
export function normalizeProcessing(proc: unknown): Required<PcmProcessing> {
  const unit = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.max(0, Math.min(1, v)) * 100) / 100 : null)
  const p = proc as PcmProcessing | null | undefined
  const stem = p?.stem === 'vocals' || p?.stem === 'music' ? p.stem : null
  return { denoise: unit(p?.denoise), enhance: unit(p?.enhance), voice: normalizeVoiceEffect(p?.voice), neural: unit(p?.neural), stem }
}

function processingKey(proc: Required<PcmProcessing>): string {
  const key =
    (proc.denoise != null ? `.dn${Math.round(proc.denoise * 100)}` : '') +
    (proc.enhance != null ? `.ve${Math.round(proc.enhance * 100)}` : '') +
    (proc.voice ? `.vx${voiceEffectKey(proc.voice)}` : '') +
    (proc.neural != null ? `.nn${Math.round(proc.neural * 100)}` : '') +
    (proc.stem ? `.st${proc.stem === 'vocals' ? 'v' : 'm'}` : '')
  // .al1: processed variants are latency-compensated (older denoised files were 25 ms late).
  return key ? `.al1${key}` : ''
}

/**
 * Bump when the decoded layout changes so stale cache files are not reused.
 * v2: samples follow timestamps (holes padded, late-starting audio offset).
 */
export const PCM_LAYOUT_VERSION = 2

/** Mono plays at full level on both sides (FFmpeg's default upmix would attenuate it by 3 dB). */
export function decodeFilterChain(channels: number): string[] {
  // Timestamp-faithful layout first (see audioTiming.ts), then the mono upmix.
  return timedAudioFilter(channels === 1 ? 'pan=stereo|c0=c0|c1=c0' : null)
}

/**
 * Denoise filter for a source whose noise floor (RMS of its quietest
 * passages) is `noiseDb`. afftdn needs its noise-floor estimate near the real
 * floor, so we measure it first. Strength 0..1 maps to 6..36 dB reduction.
 */
export function denoiseFilter(strength: number, noiseDb: number): string {
  const nr = (6 + 30 * strength).toFixed(1)
  const nf = Math.max(-80, Math.min(-20, noiseDb + 4)).toFixed(1)
  return `afftdn=nr=${nr}:nf=${nf}`
}

/**
 * Voice enhance at `amount` 0..1: cut rumble below 80 Hz, take some mud out
 * around 250 Hz, a gentle 3:1 compressor with make-up gain so quiet words
 * come forward, then lift presence around 3 kHz and air at 10 kHz. Every
 * stage is zero-latency (IIR filters, feed-forward compressor), so the
 * processed audio stays sample-aligned with the video. Loud peaks come out
 * of the compressor well below full scale, leaving room for the lift.
 */
export function voiceEnhanceFilter(amount: number): string {
  const a = Math.max(0, Math.min(1, amount))
  const f = (v: number) => v.toFixed(2)
  return [
    'highpass=f=80:poles=2',
    `equalizer=f=250:t=q:w=1:g=${f(-4 * a)}`,
    `acompressor=threshold=${f(-18 - 6 * a)}dB:ratio=${f(1 + 2 * a)}:attack=5:release=120:knee=4:makeup=${f(Math.pow(10, (4 * a) / 20))}:detection=rms`,
    `equalizer=f=3000:t=q:w=1:g=${f(5 * a)}`,
    `treble=g=${f(2 * a)}:f=10000`
  ].join(',')
}

let latencyJob: Promise<number> | null = null

/**
 * afftdn delays its output by part of its FFT window (1200 samples = 25 ms at
 * 48 kHz with FFmpeg 7), which put denoised audio a frame behind the picture.
 * Measured once per run by cross-correlating a noise burst through the same
 * binary, so a different FFmpeg build can't silently bring the offset back.
 */
export function denoiseLatencyFrames(): Promise<number> {
  return (latencyJob ??= measureDenoiseLatency().catch(() => 0))
}

async function measureDenoiseLatency(): Promise<number> {
  const n = PCM_SAMPLE_RATE
  const input = Buffer.alloc(n * PCM_BYTES_PER_FRAME)
  let s = 12345
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    const burst = i > n * 0.3 && i < n * 0.7 ? 0.4 : 0.004
    x[i] = ((s / 4294967296) * 2 - 1) * burst
    const v = Math.round(x[i] * 32767)
    input.writeInt16LE(v, i * 4)
    input.writeInt16LE(v, i * 4 + 2)
  }
  const out = await new Promise<Buffer>((resolve, reject) => {
    const p = spawnFfmpeg(['-v', 'error', '-nostdin', ...RAW_PCM_INPUT, '-i', 'pipe:0', '-af', denoiseFilter(0.5, -48), '-f', 's16le', '-acodec', 'pcm_s16le', 'pipe:1'])
    const parts: Buffer[] = []
    p.stdout?.on('data', (d: Buffer) => parts.push(d))
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error('latency probe failed'))))
    p.stdin?.on('error', () => undefined)
    p.stdin?.end(input)
  })
  const m = Math.floor(out.length / PCM_BYTES_PER_FRAME)
  let best = -Infinity
  let lag = 0
  for (let l = 0; l <= 4800; l += 1) {
    let c = 0
    for (let i = Math.floor(n * 0.32); i < n * 0.68 && i + l < m; i += 2) c += x[i] * out.readInt16LE((i + l) * 4)
    if (c > best) {
      best = c
      lag = l
    }
  }
  return lag
}

/** Drop `latency` leading frames and pad/cut to exactly `frames`, so processing keeps sample alignment. */
export function alignFilter(latency: number, frames: number): string {
  const lead = latency > 0 ? `atrim=start_sample=${latency},asetpts=N/SR/TB,` : ''
  return `${lead}apad=whole_len=${frames},atrim=end_sample=${frames}`
}

const WINDOW = 2400 // 50 ms at 48 kHz
const MAX_WINDOWS = 2000

/** Noise floor of decoded PCM: 10th percentile of 50 ms window RMS (dBFS), ignoring digital silence. */
export async function estimateNoiseFloorDb(file: string, frames: number): Promise<number> {
  const total = Math.floor(frames / WINDOW)
  if (total === 0) return -60
  const step = Math.max(1, Math.floor(total / MAX_WINDOWS))
  const levels: number[] = []
  const fh = await open(file, 'r')
  try {
    const buf = Buffer.alloc(WINDOW * PCM_BYTES_PER_FRAME)
    for (let w = 0; w < total; w += step) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, w * WINDOW * PCM_BYTES_PER_FRAME)
      const n = Math.floor(bytesRead / PCM_BYTES_PER_FRAME)
      if (!n) break
      let sum = 0
      for (let i = 0; i < n; i++) {
        const m = (buf.readInt16LE(i * 4) + buf.readInt16LE(i * 4 + 2)) / 65536
        sum += m * m
      }
      const db = 10 * Math.log10(sum / n + 1e-20)
      if (db > -90) levels.push(db)
    }
  } finally {
    await fh.close()
  }
  if (!levels.length) return -90
  levels.sort((a, b) => a - b)
  return levels[Math.floor(levels.length * 0.1)]
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const p = spawnFfmpeg(args)
    let err = ''
    p.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)))
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Audio processing failed: ${err.trim().split('\n').pop() ?? code}`))))
  })
}

const RAW_PCM_INPUT = ['-f', 's16le', '-ar', String(PCM_SAMPLE_RATE), '-ac', String(PCM_CHANNELS)]

export async function audioChannels(src: string): Promise<number> {
  const out = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', src], { timeoutMs: 20_000 })
  return parseInt(out.trim(), 10) || 0
}

async function decode(src: string, out: string): Promise<void> {
  const channels = await audioChannels(src)
  if (channels === 0) throw new Error('No audio stream')
  const tmp = `${out}.${process.pid}.${Date.now()}.part`
  await runFfmpeg([
    '-v', 'error', '-nostdin', '-y',
    '-i', src,
    '-vn', '-sn', '-dn',
    '-map', '0:a:0',
    ...decodeFilterChain(channels),
    '-ac', String(PCM_CHANNELS),
    '-ar', String(PCM_SAMPLE_RATE),
    '-f', 's16le', '-acodec', 'pcm_s16le',
    tmp
  ]).catch(async (e) => {
    await rm(tmp, { force: true })
    throw e
  })
  await rename(tmp, out)
}

/** Processed copy of already-decoded PCM (same format and length). */
async function processPcm(raw: { file: string; info: PcmInfo }, out: string, proc: Required<PcmProcessing>, label: string): Promise<void> {
  const filters: string[] = []
  let latency = 0
  let input = raw.file
  let stemTmp: string | null = null
  if (proc.stem) {
    if (!stemSeparator) throw new Error('Vocal isolation is not available')
    stemTmp = `${out}.st.${process.pid}.${Date.now()}.part`
    try {
      await stemSeparator.run(raw.file, stemTmp, proc.stem, raw.info.frames, label)
    } catch (e) {
      await rm(stemTmp, { force: true })
      throw e
    }
    input = stemTmp
  }
  let neuralTmp: string | null = null
  if (proc.neural != null) {
    if (!neuralEnhancer) throw new Error('Neural enhancement is not available')
    // Sample-aligned output (core/audio/deepFilter.ts compensates its own delay).
    neuralTmp = `${out}.nn.${process.pid}.${Date.now()}.part`
    try {
      await neuralEnhancer.run(input, neuralTmp, proc.neural, raw.info.frames, label)
    } catch (e) {
      await rm(neuralTmp, { force: true })
      if (stemTmp) await rm(stemTmp, { force: true })
      throw e
    }
    input = neuralTmp
  }
  if (proc.denoise != null) {
    filters.push(denoiseFilter(proc.denoise, await estimateNoiseFloorDb(input, raw.info.frames)))
    latency = await denoiseLatencyFrames()
  }
  if (proc.enhance != null) filters.push(voiceEnhanceFilter(proc.enhance))
  // Voice changer last; it keeps the timing (pad/trim to the source length below).
  if (proc.voice) filters.push(voiceChain(proc.voice, { rubberband: await hasFilter('rubberband') }))
  filters.push(alignFilter(latency, raw.info.frames))
  const tmp = `${out}.${process.pid}.${Date.now()}.part`
  await runFfmpeg(['-v', 'error', '-nostdin', '-y', ...RAW_PCM_INPUT, '-i', input, ...(filters.length ? ['-af', filters.join(',')] : []), '-f', 's16le', '-acodec', 'pcm_s16le', tmp])
    .catch(async (e) => {
      await rm(tmp, { force: true })
      throw e
    })
    .finally(async () => {
      if (neuralTmp) await rm(neuralTmp, { force: true })
      if (stemTmp) await rm(stemTmp, { force: true })
    })
  await rename(tmp, out)
}

/** Forget decoded files (after the cache was cleared): the next read decodes again. */
export function forgetPcmCache(): void {
  jobs.clear()
}

/** Decode (if needed) and describe a file's audio. `src` must already be validated/allowlisted. */
export async function ensurePcm(src: string, procIn?: PcmProcessing | null): Promise<{ file: string; info: PcmInfo }> {
  const proc = normalizeProcessing(procIn)
  const st = await stat(src)
  const file = join(cacheSubdir('pcm'), `${cacheKey(src, st.size, st.mtimeMs)}.v${PCM_LAYOUT_VERSION}${processingKey(proc)}.s16le`)
  let job = jobs.get(file)
  if (!job) {
    job = (async (): Promise<{ file: string; info: PcmInfo }> => {
      const have = await stat(file).catch(() => null)
      if (!have) {
        if (proc.stem) {
          // Vocal isolation needs its model; without it (or when it fails) the clip plays its full mix
          // from its own cache file, so the separated version is made once the model is there.
          const fallback = { ...proc, stem: null }
          if (proc.neural != null && !(neuralEnhancer && (await neuralEnhancer.available().catch(() => false)))) {
            // AI noise removal's model is missing: standard noise reduction, still separated.
            jobs.delete(file)
            return ensurePcm(src, { ...proc, neural: null, denoise: proc.denoise ?? proc.neural })
          }
          const ok = !!stemSeparator && (await stemSeparator.available().catch(() => false))
          if (!ok) {
            jobs.delete(file)
            return ensurePcm(src, fallback)
          }
          try {
            await processPcm(await ensurePcm(src), file, proc, basename(src))
          } catch (e) {
            console.warn('[audio] vocal isolation failed, using the full mix:', e instanceof Error ? e.message : e)
            jobs.delete(file)
            return ensurePcm(src, fallback)
          }
        } else if (proc.neural != null) {
          // Model missing or the neural pass failed / was cancelled: afftdn at the same strength
          // (served from its own cache file, so the neural one is made once the model is there).
          const fallback = { ...proc, neural: null, denoise: proc.denoise ?? proc.neural }
          const ok = !!neuralEnhancer && (await neuralEnhancer.available().catch(() => false))
          if (!ok) {
            jobs.delete(file)
            return ensurePcm(src, fallback)
          }
          try {
            await processPcm(await ensurePcm(src), file, proc, basename(src))
          } catch (e) {
            console.warn('[audio] neural enhancement failed, using standard noise reduction:', e instanceof Error ? e.message : e)
            jobs.delete(file)
            return ensurePcm(src, fallback)
          }
        } else if (processingKey(proc)) await processPcm(await ensurePcm(src), file, proc, basename(src))
        else await decode(src, file)
      }
      const size = (await stat(file)).size
      return { file, info: { sampleRate: PCM_SAMPLE_RATE, channels: PCM_CHANNELS, frames: Math.floor(size / PCM_BYTES_PER_FRAME) } }
    })()
    jobs.set(file, job)
    job.catch(() => jobs.delete(file))
  }
  return job
}

/** Read `count` frames starting at `start` (interleaved s16le). Short at end of file. */
export async function readPcm(src: string, start: number, count: number, proc?: PcmProcessing | null): Promise<Uint8Array> {
  if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count <= 0) throw new Error('Invalid PCM range')
  const { file, info } = await ensurePcm(src, proc)
  const n = Math.max(0, Math.min(count, PCM_MAX_READ_FRAMES, info.frames - start))
  if (n === 0) return new Uint8Array(0)
  const fh = await open(file, 'r')
  try {
    const buf = Buffer.alloc(n * PCM_BYTES_PER_FRAME)
    const { bytesRead } = await fh.read(buf, 0, buf.length, start * PCM_BYTES_PER_FRAME)
    return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead)
  } finally {
    await fh.close()
  }
}
