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

const jobs = new Map<string, Promise<{ file: string; info: PcmInfo }>>()

/** Channel count of the first audio stream (0 if none). */
async function audioChannels(src: string): Promise<number> {
  const out = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', src], { timeoutMs: 20_000 })
  return parseInt(out.trim(), 10) || 0
}

async function decode(src: string, out: string): Promise<void> {
  const channels = await audioChannels(src)
  if (channels === 0) throw new Error('No audio stream')
  // Mono plays at full level on both sides (FFmpeg's default upmix would attenuate it by 3 dB).
  const upmix = channels === 1 ? ['-af', 'pan=stereo|c0=c0|c1=c0'] : []
  const tmp = `${out}.${process.pid}.${Date.now()}.part`
  await new Promise<void>((resolve, reject) => {
    const p = spawnFfmpeg([
      '-v', 'error', '-nostdin', '-y',
      '-i', src,
      '-vn', '-sn', '-dn',
      '-map', '0:a:0',
      ...upmix,
      '-ac', String(PCM_CHANNELS),
      '-ar', String(PCM_SAMPLE_RATE),
      '-f', 's16le', '-acodec', 'pcm_s16le',
      tmp
    ])
    let err = ''
    p.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)))
    p.on('error', reject)
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Audio decode failed: ${err.trim().split('\n').pop() ?? code}`))))
  }).catch(async (e) => {
    await rm(tmp, { force: true })
    throw e
  })
  await rename(tmp, out)
}

/** Decode (if needed) and describe a file's audio. `src` must already be validated/allowlisted. */
export async function ensurePcm(src: string): Promise<{ file: string; info: PcmInfo }> {
  const st = await stat(src)
  const file = join(cacheSubdir('pcm'), `${cacheKey(src, st.size, st.mtimeMs)}.s16le`)
  let job = jobs.get(file)
  if (!job) {
    job = (async () => {
      const have = await stat(file).catch(() => null)
      if (!have) await decode(src, file)
      const size = (await stat(file)).size
      return { file, info: { sampleRate: PCM_SAMPLE_RATE, channels: PCM_CHANNELS, frames: Math.floor(size / PCM_BYTES_PER_FRAME) } }
    })()
    jobs.set(file, job)
    job.catch(() => jobs.delete(file))
  }
  return job
}

/** Read `count` frames starting at `start` (interleaved s16le). Short at end of file. */
export async function readPcm(src: string, start: number, count: number): Promise<Uint8Array> {
  if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count <= 0) throw new Error('Invalid PCM range')
  const { file, info } = await ensurePcm(src)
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
