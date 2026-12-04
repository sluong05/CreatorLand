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
import { join } from 'node:path'
import { cacheSubdir } from '../services/appPaths'
import { runTool, spawnFfmpeg } from '../services/ffmpeg'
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
}

const jobs = new Map<string, Promise<{ file: string; info: PcmInfo }>>()

/** Normalized processing: strength rounded to 1% so cache keys are stable. */
export function normalizeProcessing(proc: unknown): Required<PcmProcessing> {
  const d = (proc as PcmProcessing | null | undefined)?.denoise
  const denoise = typeof d === 'number' && Number.isFinite(d) ? Math.round(Math.max(0, Math.min(1, d)) * 100) / 100 : null
  return { denoise }
}

function processingKey(proc: Required<PcmProcessing>): string {
  return proc.denoise != null ? `.dn${Math.round(proc.denoise * 100)}` : ''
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
async function processPcm(raw: { file: string; info: PcmInfo }, out: string, proc: Required<PcmProcessing>): Promise<void> {
  const filters: string[] = []
  if (proc.denoise != null) filters.push(denoiseFilter(proc.denoise, await estimateNoiseFloorDb(raw.file, raw.info.frames)))
  const tmp = `${out}.${process.pid}.${Date.now()}.part`
  await runFfmpeg(['-v', 'error', '-nostdin', '-y', ...RAW_PCM_INPUT, '-i', raw.file, ...(filters.length ? ['-af', filters.join(',')] : []), '-f', 's16le', '-acodec', 'pcm_s16le', tmp]).catch(async (e) => {
    await rm(tmp, { force: true })
    throw e
  })
  await rename(tmp, out)
}

/** Decode (if needed) and describe a file's audio. `src` must already be validated/allowlisted. */
export async function ensurePcm(src: string, procIn?: PcmProcessing | null): Promise<{ file: string; info: PcmInfo }> {
  const proc = normalizeProcessing(procIn)
  const st = await stat(src)
  const file = join(cacheSubdir('pcm'), `${cacheKey(src, st.size, st.mtimeMs)}.v${PCM_LAYOUT_VERSION}${processingKey(proc)}.s16le`)
  let job = jobs.get(file)
  if (!job) {
    job = (async () => {
      const have = await stat(file).catch(() => null)
      if (!have) {
        if (processingKey(proc)) await processPcm(await ensurePcm(src), file, proc)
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
