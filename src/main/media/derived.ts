/**
 * Generated media derived from originals: library posters, timeline thumbnail
 * strips, audio waveforms and HEIC conversion. Everything is written to the app
 * cache, keyed by path + size + mtime (so an edited/replaced file regenerates),
 * written atomically, and never touches the original file.
 *
 * Pure Node (no Electron import) so it can be unit-tested with real FFmpeg.
 */
import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { extensionOf, mediaKindForPath } from '../../shared/mediaFormats'
import { cacheSubdir } from '../services/appPaths'
import { binaryPaths, runTool, spawnFfmpeg } from '../services/ffmpeg'
import { InFlight, cacheKey, exists, produceAtomically } from './cache'
import { timedAudioFilter } from './audioTiming'
import { imageOrientation } from './orientation'
import { orientationFilter } from '../../core/media/exif'

const inflight = new InFlight<unknown>()

async function keyOf(path: string): Promise<string> {
  const st = await stat(path)
  return cacheKey(path, st.size, st.mtimeMs)
}

async function durationSec(path: string): Promise<number> {
  const out = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path], { timeoutMs: 30_000 })
  const d = Number(out.trim())
  return Number.isFinite(d) && d > 0 ? d : 0
}

// ---------------------------------------------------------------------------
// HEIC / HEIF → PNG (full quality, used instead of the original by preview and export)
// ---------------------------------------------------------------------------

function execBinary(bin: string, args: string[], timeoutMs = 120_000): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, _o, stderr) =>
      err ? reject(new Error(`${bin.split('/').pop()} failed: ${String(stderr).trim().split('\n').pop() || err.message}`)) : resolve()
    )
  )
}

export function isHeic(path: string): boolean {
  const ext = extensionOf(path)
  return ext === 'heic' || ext === 'heif'
}

/**
 * Convert a HEIC/HEIF still to PNG. On macOS uses the built-in `sips` (handles
 * every iPhone HEIC, keeps orientation); elsewhere falls back to FFmpeg.
 */
export async function convertHeic(path: string, opts: { platform?: NodeJS.Platform } = {}): Promise<string> {
  const out = join(cacheSubdir('converted'), `${await keyOf(path)}.png`)
  return inflight.run(`heic:${out}`, () =>
    produceAtomically(out, async (tmp) => {
      if ((opts.platform ?? process.platform) === 'darwin') {
        await execBinary('/usr/bin/sips', ['-s', 'format', 'png', path, '--out', tmp])
      } else {
        await runTool('ffmpeg', ['-v', 'error', '-y', '-i', path, '-frames:v', '1', tmp], { timeoutMs: 120_000 }).catch(() => {
          throw new Error('HEIC conversion needs macOS (this FFmpeg build cannot read HEIC)')
        })
      }
    })
  ) as Promise<string>
}

// ---------------------------------------------------------------------------
// Poster (library card thumbnail)
// ---------------------------------------------------------------------------

/**
 * One small image representing the media: a frame near the start of a video
 * (min(1s, 10%)), or a downscaled copy of an image (PNG, keeps transparency).
 * `decodePath` lets callers pass a converted file (HEIC) to read from.
 */
export async function poster(path: string, opts: { decodePath?: string; height?: number } = {}): Promise<string> {
  const kind = mediaKindForPath(path)
  if (kind === 'audio' || !kind) throw new Error('Audio files have no poster; use the waveform')
  const height = Math.max(32, Math.min(1080, Math.round(opts.height ?? 270)))
  const src = opts.decodePath ?? path
  const ext = kind === 'image' ? 'png' : 'jpg'
  // Upright per EXIF (PH-026): FFmpeg decodes the stored orientation. Turned posters get their own name.
  const orient = kind === 'image' ? await imageOrientation(src) : null
  const turn = orientationFilter(orient)
  const out = join(cacheSubdir('posters'), `${await keyOf(path)}-h${height}${turn ? `-o${orient}` : ''}.${ext}`)
  return inflight.run(`poster:${out}`, () =>
    produceAtomically(out, async (tmp) => {
      const scale = `scale=-2:'min(${height},ih)':flags=bicubic`
      if (kind === 'image') {
        // Some FFmpeg builds turn JPEGs by EXIF themselves (and others don't, nor PNG/WebP): turn explicitly.
        await runTool('ffmpeg', ['-v', 'error', '-y', ...(turn ? ['-noautorotate'] : []), '-i', src, '-frames:v', '1', '-vf', turn ? `${turn},${scale}` : scale, tmp], { timeoutMs: 60_000 })
        return
      }
      const d = await durationSec(src)
      const at = Math.min(1, d * 0.1)
      try {
        await runTool('ffmpeg', ['-v', 'error', '-y', '-ss', at.toFixed(3), '-i', src, '-frames:v', '1', '-vf', scale, '-q:v', '4', tmp], { timeoutMs: 60_000 })
      } catch {
        // Some files fail to seek; read the first frame instead.
        await runTool('ffmpeg', ['-v', 'error', '-y', '-i', src, '-frames:v', '1', '-vf', scale, '-q:v', '4', tmp], { timeoutMs: 60_000 })
      }
      if (!(await exists(tmp))) throw new Error('No frame could be decoded')
    })
  ) as Promise<string>
}

// ---------------------------------------------------------------------------
// Thumbnail strip (timeline)
// ---------------------------------------------------------------------------

export const MAX_THUMBNAILS = 600

export interface ThumbnailStrip {
  /** Actual spacing between frames (may be larger than requested for long media). */
  intervalSec: number
  /** files[i] shows the frame at i * intervalSec (source time). */
  files: string[]
}

/** Spacing actually used for a requested interval, so no strip exceeds MAX_THUMBNAILS frames. */
export function effectiveInterval(durationSec: number, requested: number): number {
  const req = Math.max(0.04, Number.isFinite(requested) ? requested : 1)
  const min = durationSec / MAX_THUMBNAILS
  // Round to milliseconds so the cache key is stable.
  return Math.round(Math.max(req, min) * 1000) / 1000
}

export async function thumbnailStrip(path: string, opts: { intervalSec: number; height: number; decodePath?: string }): Promise<ThumbnailStrip> {
  const kind = mediaKindForPath(path)
  if (kind === 'audio' || !kind) throw new Error('Audio files have no thumbnails')
  const height = Math.max(16, Math.min(720, Math.round(opts.height || 60)))
  if (kind === 'image') {
    return { intervalSec: Math.max(0.04, opts.intervalSec || 1), files: [await poster(path, { decodePath: opts.decodePath, height })] }
  }
  const src = opts.decodePath ?? path
  const d = await durationSec(src)
  const interval = effectiveInterval(d, opts.intervalSec)
  const dir = join(cacheSubdir('thumbs'), `${await keyOf(path)}-h${height}-i${interval}`)
  const manifest = join(dir, 'strip.json')
  return inflight.run(`thumbs:${dir}`, async () => {
    if (await exists(manifest)) {
      const m = JSON.parse(await readFile(manifest, 'utf8')) as { intervalSec: number; count: number }
      return { intervalSec: m.intervalSec, files: frameFiles(dir, m.count) }
    }
    const tmp = `${dir}.partial-${process.pid}-${Date.now()}`
    await mkdir(tmp, { recursive: true })
    try {
      if (interval >= 2) {
        // Sparse strip: one fast input seek per frame (a few parallel ffmpeg
        // processes) instead of decoding the whole file.
        const n = Math.max(1, Math.ceil(d / interval))
        const files = frameFiles(tmp, n)
        let next = 0
        const worker = async () => {
          while (next < n) {
            const i = next++
            const t = Math.max(0, Math.min(i * interval, d - 0.05))
            await runTool('ffmpeg', ['-v', 'error', '-y', '-ss', t.toFixed(3), '-i', src, '-an', '-sn', '-frames:v', '1', '-vf', `scale=-2:${height}:flags=fast_bilinear`, '-q:v', '5', files[i]], { timeoutMs: 60_000 }).catch(() => undefined)
          }
        }
        await Promise.all(Array.from({ length: 4 }, worker))
        // Fill any frame that failed to decode with its neighbour so indices stay aligned.
        for (let i = 0; i < n; i++) {
          if (await exists(files[i])) continue
          const j = [i - 1, i + 1].find((k) => k >= 0 && k < n)
          if (j !== undefined && (await exists(files[j]))) await writeFile(files[i], await readFile(files[j]))
        }
      } else {
        await runTool('ffmpeg', ['-v', 'error', '-y', '-i', src, '-an', '-sn', '-vf', `fps=1/${interval}:round=down,scale=-2:${height}:flags=fast_bilinear`, '-q:v', '5', join(tmp, '%05d.jpg')], { timeoutMs: 30 * 60_000 })
      }
      const count = (await readdir(tmp)).filter((f) => f.endsWith('.jpg')).length
      if (count === 0) throw new Error('No frames could be decoded')
      await writeFile(join(tmp, 'strip.json'), JSON.stringify({ intervalSec: interval, count }))
      await rm(dir, { recursive: true, force: true })
      await rename(tmp, dir)
      return { intervalSec: interval, files: frameFiles(dir, count) }
    } catch (e) {
      await rm(tmp, { recursive: true, force: true })
      throw e
    }
  }) as Promise<ThumbnailStrip>
}

function frameFiles(dir: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => join(dir, `${String(i + 1).padStart(5, '0')}.jpg`))
}

// ---------------------------------------------------------------------------
// Waveform peaks
// ---------------------------------------------------------------------------

export const PEAKS_PER_SECOND = 100
const WAVE_RATE = 8000
const SAMPLES_PER_PEAK = WAVE_RATE / PEAKS_PER_SECOND

export interface Waveform {
  peaksPerSecond: number
  /** Max absolute amplitude per bucket of the mono mix, 0..1. */
  peaks: number[]
}

/** Streaming reducer from mono s16le PCM chunks to 1-byte peak buckets. */
export class PeakAccumulator {
  private out: number[] = []
  private max = 0
  private n = 0
  private odd: number | null = null
  constructor(private samplesPerPeak = SAMPLES_PER_PEAK) {}
  push(chunk: Buffer): void {
    let i = 0
    if (this.odd !== null && chunk.length > 0) {
      this.sample(Buffer.from([this.odd, chunk[0]]).readInt16LE(0))
      this.odd = null
      i = 1
    }
    for (; i + 1 < chunk.length; i += 2) this.sample(chunk.readInt16LE(i))
    if (i < chunk.length) this.odd = chunk[i]
  }
  private sample(v: number): void {
    const a = v < 0 ? -v : v
    if (a > this.max) this.max = a
    if (++this.n === this.samplesPerPeak) this.flush()
  }
  private flush(): void {
    this.out.push(Math.min(255, Math.round((this.max / 32768) * 255)))
    this.max = 0
    this.n = 0
  }
  finish(): Uint8Array {
    if (this.n > 0) this.flush()
    return Uint8Array.from(this.out)
  }
}

/** Reduce a whole mono s16le PCM buffer to peak buckets (exported for tests). */
export function peaksFromPcm(pcm: Buffer, samplesPerPeak = SAMPLES_PER_PEAK): Uint8Array {
  const acc = new PeakAccumulator(samplesPerPeak)
  acc.push(pcm)
  return acc.finish()
}

/** Decode the audio once at a low rate and store 100 peaks/second (1 byte each). */
export async function waveform(path: string, opts: { decodePath?: string } = {}): Promise<Waveform> {
  const src = opts.decodePath ?? path
  const out = join(cacheSubdir('waveforms'), `${await keyOf(path)}.v2.peaks`)
  const bytes = (await inflight.run(`wave:${out}`, async () => {
    if (await exists(out)) return new Uint8Array(await readFile(out))
    if (!binaryPaths().ffmpeg) throw new Error('ffmpeg binary not found')
    const proc = spawnFfmpeg(['-v', 'error', '-i', src, '-vn', '-sn', ...timedAudioFilter(), '-ac', '1', '-ar', String(WAVE_RATE), '-f', 's16le', 'pipe:1'])
    const acc = new PeakAccumulator()
    let stderr = ''
    proc.stdout!.on('data', (c: Buffer) => acc.push(c))
    proc.stderr!.on('data', (c: Buffer) => (stderr += c.toString()))
    const code: number = await new Promise((resolve, reject) => {
      proc.on('error', reject)
      proc.on('close', (c) => resolve(c ?? 1))
    })
    if (code !== 0) throw new Error(`Could not read audio: ${stderr.trim().split('\n').pop() ?? code}`)
    const peaks = acc.finish()
    await produceAtomically(out, (tmp) => writeFile(tmp, peaks))
    return peaks
  })) as Uint8Array
  return { peaksPerSecond: PEAKS_PER_SECOND, peaks: Array.from(bytes, (b) => b / 255) }
}
