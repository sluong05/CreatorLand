/**
 * Reversed playback copy of a video, for smooth live preview of reversed clips.
 *
 * Playing a file backwards with seeks shows a few frames per second at best, so
 * the media job queue renders the video stream once backwards into the cache
 * (`reversed/<key>.mp4`, video only: reversed audio comes from the PCM cache).
 * Preview plays this copy forwards at the clip speed; the frame at reversed time
 * r is the source frame at time (duration − r). Paused frames and export still
 * come from the original (exact frames), so this file only affects smoothness.
 *
 * FFmpeg's `reverse` filter keeps every frame of its input in memory, so the
 * video is first cut into short key-frame-aligned chunks, each chunk is reversed
 * on its own, and the reversed chunks are joined last-to-first.
 */
import type { ChildProcess } from 'node:child_process'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawnFfmpeg } from '../services/ffmpeg'

/** Chunk length (s). Short enough that one reversed chunk fits in memory at 1080p. */
export const REVERSE_CHUNK_SEC = 2
/** Reversed preview copies are at most this tall (they are a preview, like proxies). */
export const REVERSE_MAX_HEIGHT = 1080

export interface ReverseOptions {
  /** Source duration (µs), for progress. */
  durationUs: number
  onProgress?: (fraction: number) => void
  /** Registers how to kill the running FFmpeg (called again for every step). */
  setKill?: (kill: () => void) => void
  isCancelled?: () => boolean
}

const ENCODE = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p']

/** Pass 1 arguments: scale and cut into key-frame-aligned chunks. Exported for tests. */
export function chunkArgs(src: string, pattern: string): string[] {
  return [
    '-v', 'error', '-y', '-nostats', '-progress', 'pipe:1',
    '-i', src,
    '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', `scale=-2:'min(${REVERSE_MAX_HEIGHT},ih)'`,
    ...ENCODE,
    '-force_key_frames', `expr:gte(t,n_forced*${REVERSE_CHUNK_SEC})`,
    '-f', 'segment', '-segment_time', String(REVERSE_CHUNK_SEC), '-reset_timestamps', '1',
    pattern
  ]
}

function run(args: string[], opts: ReverseOptions, onTime?: (us: number) => void): Promise<void> {
  if (opts.isCancelled?.()) return Promise.reject(new Error('cancelled'))
  const proc: ChildProcess = spawnFfmpeg(args)
  opts.setKill?.(() => proc.kill('SIGKILL'))
  let stderr = ''
  proc.stdout!.on('data', (c: Buffer) => {
    if (!onTime) return
    const all = [...c.toString().matchAll(/out_time_us=(\d+)/g)]
    if (all.length) onTime(Number(all[all.length - 1][1]))
  })
  proc.stderr!.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-4000)))
  return new Promise((resolve, reject) => {
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (opts.isCancelled?.()) reject(new Error('cancelled'))
      else if (code === 0) resolve()
      else reject(new Error(stderr.trim().split('\n').pop() || `ffmpeg exited with ${code}`))
    })
  })
}

/** Write the reversed copy of `src`'s video stream to `out` (an .mp4). */
export async function reverseVideo(src: string, out: string, opts: ReverseOptions): Promise<void> {
  const work = join(dirname(out), `work-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(work, { recursive: true })
  const progress = (f: number) => opts.onProgress?.(Math.min(0.99, Math.max(0, f)))
  const dur = Math.max(1, opts.durationUs)
  try {
    // 1. Cut (60% of the work: full decode + encode).
    await run(chunkArgs(src, join(work, 'c%05d.mp4')), opts, (us) => progress((us / dur) * 0.6))
    const chunks = (await readdir(work)).filter((f) => /^c\d+\.mp4$/.test(f)).sort()
    if (!chunks.length) throw new Error('This video has no frames to reverse')
    // 2. Reverse each chunk.
    for (let i = 0; i < chunks.length; i++) {
      await run(['-v', 'error', '-y', '-i', join(work, chunks[i]), '-vf', 'reverse', ...ENCODE, '-g', '30', join(work, `r${chunks[i]}`)], opts)
      progress(0.6 + (0.38 * (i + 1)) / chunks.length)
    }
    // 3. Join last chunk first.
    const list = chunks
      .slice()
      .reverse()
      .map((c) => `file '${join(work, `r${c}`).replace(/'/g, "'\\''")}'`)
      .join('\n')
    await writeFile(join(work, 'list.txt'), list + '\n')
    await run(['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(work, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', out], opts)
    progress(1)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
