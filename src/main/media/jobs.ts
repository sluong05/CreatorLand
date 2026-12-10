/**
 * Background FFmpeg jobs for media: edit proxies (low-res, fast-seeking H.264
 * for smooth preview of large files) and full-quality conversions of formats
 * Chromium cannot decode. One job runs at a time (FFmpeg already uses all
 * cores); jobs report progress and can be cancelled. Outputs go to the cache
 * atomically, so a cancelled or crashed job never leaves a usable-looking file.
 */
import { rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { MediaJob, MediaJobKind } from '../../shared/ipc'
import { conversionExtension } from '../../shared/mediaSupport'
import { mediaKindForPath } from '../../shared/mediaFormats'
import { cacheSubdir } from '../services/appPaths'
import { runTool, spawnFfmpeg } from '../services/ffmpeg'
import { cacheKey, exists } from './cache'
import { convertHeic, isHeic } from './derived'
import { reverseVideo } from './reverse'

/** FFmpeg arguments (between input and output) for each job kind. Exported for tests. */
export function jobArgs(kind: MediaJobKind, mediaKind: 'video' | 'image' | 'audio', info: { videoPlayable?: boolean } = {}): string[] {
  if (kind === 'proxy') {
    return ['-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale=-2:'min(540,ih)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']
  }
  if (mediaKind === 'audio') return ['-map', '0:a:0', '-vn', '-c:a', 'flac']
  // Video conversion: re-encode video only if Chromium can't play it.
  // Interlaced camera formats (MPEG-2, AVCHD, DV in AVI/MTS/MXF) are deinterlaced; progressive frames pass untouched.
  const video = info.videoPlayable ? ['-c:v', 'copy'] : ['-vf', 'yadif=mode=0:deint=interlaced', '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p']
  return ['-map', '0:v:0', '-map', '0:a:0?', ...video, '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']
}

/** Parse FFmpeg `-progress` output; returns the latest out_time in µs or null. */
export function parseProgressTime(text: string): number | null {
  const all = [...text.matchAll(/out_time_us=(\d+)/g)]
  if (!all.length) return null
  return Number(all[all.length - 1][1])
}

interface Running {
  job: MediaJob
  cancel: () => void
}

type Emit = (job: MediaJob) => void

export class MediaJobQueue {
  private seq = 0
  private queue: { job: MediaJob; videoPlayable: boolean }[] = []
  private running: Running | null = null
  private jobs = new Map<string, MediaJob>()

  constructor(private emit: Emit) {}

  list(): MediaJob[] {
    return [...this.jobs.values()]
  }

  async start(kind: MediaJobKind, path: string, opts: { videoPlayable?: boolean } = {}): Promise<MediaJob> {
    const mediaKind = mediaKindForPath(path)
    if (!mediaKind) throw new Error('Unsupported file type')
    if (kind === 'proxy' && mediaKind !== 'video') throw new Error('Proxies are only made for videos')
    if (kind === 'reverse' && mediaKind !== 'video') throw new Error('Only videos get a reversed preview copy')
    // Reuse a queued/running job for the same output.
    for (const j of this.jobs.values()) if (j.path === path && j.kind === kind && (j.state === 'queued' || j.state === 'running')) return j
    const st = await stat(path)
    const key = cacheKey(path, st.size, st.mtimeMs)
    const ext = kind === 'proxy' || kind === 'reverse' ? 'mp4' : conversionExtension(mediaKind)
    const outputPath = join(cacheSubdir(kind === 'proxy' ? 'proxies' : kind === 'reverse' ? 'reversed' : 'converted'), `${key}.${ext}`)
    const job: MediaJob = { id: `job_${++this.seq}`, kind, path, outputPath, state: 'queued', progress: 0 }
    this.jobs.set(job.id, job)
    if (await exists(outputPath)) {
      this.update(job, { state: 'done', progress: 1 })
      return job
    }
    this.queue.push({ job, videoPlayable: !!opts.videoPlayable })
    this.emit({ ...job })
    void this.pump()
    return job
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id)
    if (!job) return false
    if (this.running?.job.id === id) {
      this.running.cancel()
      return true
    }
    const i = this.queue.findIndex((q) => q.job.id === id)
    if (i >= 0) {
      this.queue.splice(i, 1)
      this.update(job, { state: 'cancelled' })
      return true
    }
    return false
  }

  /** Resolves when the job reaches a final state (used by tests). */
  waitFor(id: string): Promise<MediaJob> {
    return new Promise((resolve) => {
      const check = () => {
        const j = this.jobs.get(id)
        if (!j || j.state === 'done' || j.state === 'failed' || j.state === 'cancelled') resolve({ ...j! })
        else setTimeout(check, 50)
      }
      check()
    })
  }

  private update(job: MediaJob, patch: Partial<MediaJob>): void {
    Object.assign(job, patch)
    this.emit({ ...job })
  }

  private async pump(): Promise<void> {
    if (this.running) return
    const next = this.queue.shift()
    if (!next) return
    const { job, videoPlayable } = next
    const tmp = job.outputPath.replace(/(\.\w+)$/, `.partial-${process.pid}$1`)
    let cancelled = false
    let kill: () => void = () => {
      cancelled = true
    }
    this.running = { job, cancel: () => kill() }
    this.update(job, { state: 'running' })
    try {
      const mediaKind = mediaKindForPath(job.path)!
      if (job.kind === 'convert' && mediaKind === 'image') {
        if (!isHeic(job.path)) throw new Error('This image format does not need conversion')
        const out = await convertHeic(job.path)
        if (out !== job.outputPath) await rename(out, job.outputPath).catch(() => undefined)
      } else if (job.kind === 'reverse') {
        const durOut = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', job.path], { timeoutMs: 30_000 }).catch(() => '0')
        let lastEmit = 0
        await reverseVideo(job.path, tmp, {
          durationUs: Math.max(1, Number(durOut.trim()) * 1e6 || 1),
          isCancelled: () => cancelled,
          setKill: (k) => {
            kill = () => {
              cancelled = true
              k()
            }
          },
          onProgress: (f) => {
            const now = Date.now()
            if (now - lastEmit < 200) return
            lastEmit = now
            this.update(job, { progress: f })
          }
        })
        if (cancelled) throw new CancelledError()
        await rename(tmp, job.outputPath)
      } else {
        const durOut = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', job.path], { timeoutMs: 30_000 }).catch(() => '0')
        const durUs = Math.max(1, Number(durOut.trim()) * 1e6 || 1)
        const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-i', job.path, ...jobArgs(job.kind, mediaKind, { videoPlayable }), tmp]
        if (cancelled) throw new CancelledError()
        const proc = spawnFfmpeg(args)
        kill = () => {
          cancelled = true
          proc.kill('SIGKILL')
        }
        let stderr = ''
        let lastEmit = 0
        proc.stdout!.on('data', (c: Buffer) => {
          const t = parseProgressTime(c.toString())
          if (t === null) return
          const now = Date.now()
          if (now - lastEmit < 200) return
          lastEmit = now
          this.update(job, { progress: Math.min(0.99, Math.max(0, t / durUs)) })
        })
        proc.stderr!.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-4000)))
        const code: number = await new Promise((resolve, reject) => {
          proc.on('error', reject)
          proc.on('close', (c) => resolve(c ?? 1))
        })
        if (cancelled) throw new CancelledError()
        if (code !== 0) throw new Error(stderr.trim().split('\n').pop() || `ffmpeg exited with ${code}`)
        await rename(tmp, job.outputPath)
      }
      this.update(job, { state: 'done', progress: 1 })
    } catch (e) {
      await rm(tmp, { force: true })
      if (e instanceof CancelledError || cancelled) this.update(job, { state: 'cancelled' })
      else this.update(job, { state: 'failed', error: e instanceof Error ? e.message : String(e) })
    } finally {
      this.running = null
      void this.pump()
    }
  }
}

class CancelledError extends Error {}
