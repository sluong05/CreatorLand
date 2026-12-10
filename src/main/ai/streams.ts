/**
 * FFmpeg plumbing for the AI tools: decode audio to PCM, stream raw RGBA
 * frames out of a video, and encode RGBA frames (with alpha) back into a file.
 * Everything is spawned with argument arrays (no shell) and is cancellable via
 * an AbortSignal.
 */
import type { ChildProcess } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { projectsRoot } from '../services/appPaths'
import { spawnFfmpeg } from '../services/ffmpeg'
import { timedAudioFilter } from '../media/audioTiming'
import { orientationFilter } from '../../core/media/exif'

export class CancelledError extends Error {
  constructor() {
    super('Cancelled')
  }
}

/** Where AI tools write new media: `<projects root>/Generated/<kind>` (kept with the user's projects, not in a cache). */
export function generatedDir(kind: string): string {
  const dir = join(projectsRoot(), 'Generated', kind)
  mkdirSync(dir, { recursive: true })
  return dir
}

export function generatedRoot(): string {
  const dir = join(projectsRoot(), 'Generated')
  mkdirSync(dir, { recursive: true })
  return dir
}

const sec = (us: number) => (us / 1e6).toFixed(6)

function seekArgs(startUs: number, durUs: number): string[] {
  return [...(startUs > 0 ? ['-ss', sec(startUs)] : []), ...(durUs > 0 ? ['-t', sec(durUs)] : [])]
}

function track(proc: ChildProcess, signal?: AbortSignal): Promise<{ code: number; stderr: string }> {
  let stderr = ''
  proc.stderr?.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-4000)))
  const onAbort = () => proc.kill('SIGKILL')
  signal?.addEventListener('abort', onAbort, { once: true })
  return new Promise((resolve, reject) => {
    proc.on('error', reject)
    proc.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      resolve({ code: code ?? 1, stderr })
    })
  })
}

function failIf(r: { code: number; stderr: string }, signal?: AbortSignal): void {
  if (signal?.aborted) throw new CancelledError()
  if (r.code !== 0) throw new Error(r.stderr.trim().split('\n').pop() || `ffmpeg exited with ${r.code}`)
}

/** Decode a span of a file's first audio stream to 16 kHz mono float PCM (what Whisper expects). */
export async function readPcm16k(path: string, startUs: number, durUs: number, signal?: AbortSignal): Promise<Float32Array> {
  if (signal?.aborted) throw new CancelledError()
  const proc = spawnFfmpeg(['-v', 'error', '-nostdin', ...seekArgs(startUs, durUs), '-i', path, '-map', '0:a:0', '-vn', ...timedAudioFilter(), '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'])
  const chunks: Buffer[] = []
  proc.stdout!.on('data', (c: Buffer) => chunks.push(c))
  const r = await track(proc, signal)
  failIf(r, signal)
  const buf = Buffer.concat(chunks)
  const out = new Float32Array(Math.floor(buf.byteLength / 4))
  Buffer.from(out.buffer).set(buf.subarray(0, out.length * 4))
  return out
}

export interface FrameSource {
  width: number
  height: number
  /** Yields one RGBA frame (width*height*4 bytes) at a time. */
  frames(): AsyncGenerator<Uint8Array>
  done: Promise<void>
}

/**
 * Stream RGBA frames from a span of a video (or a single image) at a fixed
 * frame rate and size. Back-pressure: decoding pauses while the consumer works.
 */
export function readFrames(path: string, opts: { startUs: number; durUs: number; width: number; height: number; fps?: number; image?: boolean; orientation?: number; signal?: AbortSignal }): FrameSource {
  const { width, height } = opts
  // A still with an EXIF orientation (PH-026) is turned upright first, as the app shows it.
  const turn = opts.image ? orientationFilter(opts.orientation) : ''
  const filters = [...(turn ? [turn] : []), ...(opts.fps ? [`fps=${opts.fps}`] : []), `scale=${width}:${height}:flags=bicubic`, 'format=rgba']
  const args = ['-v', 'error', '-nostdin', ...(opts.image ? [] : seekArgs(opts.startUs, opts.durUs)), ...(turn ? ['-noautorotate'] : []), '-i', path, '-map', '0:v:0', '-an', '-vf', filters.join(','), ...(opts.image ? ['-frames:v', '1'] : []), '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']
  const proc = spawnFfmpeg(args)
  const done = track(proc, opts.signal).then((r) => failIf(r, opts.signal))
  done.catch(() => undefined)
  const frameBytes = width * height * 4
  async function* frames(): AsyncGenerator<Uint8Array> {
    let pending: Buffer[] = []
    let have = 0
    const stdout = proc.stdout!
    try {
      for await (const chunk of stdout as AsyncIterable<Buffer>) {
        pending.push(chunk)
        have += chunk.length
        while (have >= frameBytes) {
          const all = Buffer.concat(pending)
          const frame = new Uint8Array(all.subarray(0, frameBytes))
          const rest = all.subarray(frameBytes)
          pending = rest.length ? [rest] : []
          have = rest.length
          yield frame
        }
      }
    } finally {
      if (proc.exitCode === null) proc.kill('SIGKILL')
    }
    await done
  }
  return { width, height, frames, done }
}

export interface FrameSink {
  write(rgba: Uint8Array): Promise<void>
  finish(): Promise<void>
}

/**
 * Encode RGBA frames. Videos become VP9 WebM with an alpha channel (Chromium
 * plays it with transparency, so preview and export composite it like any
 * clip), keeping the source span's audio; images become PNG.
 */
export function writeFrames(outPath: string, opts: { width: number; height: number; fps: number; audioFrom?: { path: string; startUs: number; durUs: number }; image?: boolean; signal?: AbortSignal; /** Opaque high-quality H.264 MP4 (BT.709) instead of VP9 with alpha (upscale, object removal). */ opaque?: boolean }): FrameSink {
  const input = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${opts.width}x${opts.height}`, '-framerate', String(opts.fps), '-i', 'pipe:0']
  const args = opts.image
    ? ['-v', 'error', '-y', ...input, '-frames:v', '1', '-c:v', 'png', outPath]
    : opts.opaque
      ? [
          '-v', 'error', '-y', ...input,
          ...(opts.audioFrom ? [...seekArgs(opts.audioFrom.startUs, opts.audioFrom.durUs), '-i', opts.audioFrom.path] : []),
          '-map', '0:v:0', ...(opts.audioFrom ? ['-map', '1:a:0?'] : []),
          '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
          '-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
          ...(opts.audioFrom ? ['-c:a', 'aac', '-b:a', '256k'] : []),
          '-movflags', '+faststart', '-f', 'mp4', outPath
        ]
      : [
        '-v', 'error', '-y', ...input,
        ...(opts.audioFrom ? [...seekArgs(opts.audioFrom.startUs, opts.audioFrom.durUs), '-i', opts.audioFrom.path] : []),
        '-map', '0:v:0', ...(opts.audioFrom ? ['-map', '1:a:0?'] : []),
        '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-auto-alt-ref', '0',
        ...(opts.audioFrom ? ['-c:a', 'libopus', '-b:a', '160k'] : []),
        '-f', 'webm', outPath
      ]
  const proc = spawnFfmpeg(args)
  const result = track(proc, opts.signal)
  const stdin = proc.stdin!
  let broken: Error | null = null
  stdin.on('error', (e) => (broken = e))
  return {
    write(rgba) {
      if (opts.signal?.aborted) return Promise.reject(new CancelledError())
      if (broken) return Promise.reject(broken)
      return new Promise((resolve, reject) => {
        const ok = stdin.write(rgba, (err) => (err ? reject(err) : undefined))
        if (ok) resolve()
        else stdin.once('drain', () => resolve())
      })
    },
    async finish() {
      stdin.end()
      failIf(await result, opts.signal)
    }
  }
}

/** Scale (w, h) to fit inside `max` on the long side, with even dimensions (required by VP9 4:2:0). */
export function workingSize(w: number, h: number, max: number): { width: number; height: number } {
  const s = Math.min(1, max / Math.max(w, h))
  const even = (v: number) => Math.max(2, Math.round((v * s) / 2) * 2)
  return { width: even(w), height: even(h) }
}
