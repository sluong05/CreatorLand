/**
 * Background FFmpeg jobs for media: edit proxies (low-res, fast-seeking H.264
 * for smooth preview of large files) and full-quality conversions of formats
 * Chromium cannot decode. One job runs at a time (FFmpeg already uses all
 * cores); jobs report progress and can be cancelled. Outputs go to the cache
 * atomically, so a cancelled or crashed job never leaves a usable-looking file.
 */
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DerivedJobSpec, MediaJob, MediaJobKind } from '../../shared/ipc'
import { conversionExtension } from '../../shared/mediaSupport'
import { mediaKindForPath } from '../../shared/mediaFormats'
import { cacheSubdir } from '../services/appPaths'
import { proxyHeight } from '../../shared/appSettings'
import { proxyDir } from '../settingsStore'
import { runTool, spawnFfmpeg } from '../services/ffmpeg'
import { cacheKey, exists } from './cache'
import { convertHeic, isHeic } from './derived'
import { reverseVideo } from './reverse'
import { renderDerived } from './derivedVideo'
import { derivedKey, isDenoiseLevel } from '../../core/media/derivedVideo'

/** FFmpeg arguments (between input and output) for each job kind. Exported for tests. */
export function jobArgs(kind: MediaJobKind, mediaKind: 'video' | 'image' | 'audio', info: { videoPlayable?: boolean; proxyHeight?: number; intra?: boolean } = {}): string[] {
  if (kind === 'proxy' && info.intra) {
    // PF-017 all-intra proxy: every frame is a key frame (no B-frames), so any seek decodes one frame.
    const h = proxyHeight(info.proxyHeight)
    return ['-map', '0:v:0', '-map', '0:a:0?', '-vf', `scale=-2:'min(${h},ih)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'fastdecode', '-crf', '23', '-g', '1', '-bf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']
  }
  if (kind === 'proxy') {
    // PF-003: the proxy's short side (540 / 720 / 1080), never upscaled.
    const h = proxyHeight(info.proxyHeight)
    return ['-map', '0:v:0', '-map', '0:a:0?', '-vf', `scale=-2:'min(${h},ih)'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']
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
  private queue: { job: MediaJob; videoPlayable: boolean; proxyHeight: number; intra: boolean }[] = []
  private running: Running | null = null
  private jobs = new Map<string, MediaJob>()

  constructor(private emit: Emit) {}

  list(): MediaJob[] {
    return [...this.jobs.values()]
  }

  async start(kind: MediaJobKind, path: string, opts: { videoPlayable?: boolean; derived?: DerivedJobSpec; proxyHeight?: number; intra?: boolean } = {}): Promise<MediaJob> {
    const mediaKind = mediaKindForPath(path)
    if (!mediaKind) throw new Error('Unsupported file type')
    if (kind === 'proxy' && mediaKind !== 'video') throw new Error('Proxies are only made for videos')
    if (kind === 'reverse' && mediaKind !== 'video') throw new Error('Only videos get a reversed preview copy')
    const derived = kind === 'derived' ? checkDerivedSpec(opts.derived) : undefined
    if (kind === 'derived' && mediaKind !== 'video') throw new Error('Noise reduction, deflicker and optical flow work on videos')
    const st = await stat(path)
    const key = cacheKey(path, st.size, st.mtimeMs)
    const ext = kind === 'proxy' || kind === 'reverse' || kind === 'derived' ? 'mp4' : conversionExtension(mediaKind)
    const dir = kind === 'proxy' ? 'proxies' : kind === 'reverse' ? 'reversed' : kind === 'derived' ? 'derived' : 'converted'
    const ph = proxyHeight(opts.proxyHeight)
    const intra = kind === 'proxy' && !!opts.intra
    // 540p proxies keep their original name (made before PF-003); other sizes and all-intra proxies are separate files.
    const proxyName = `${key}${ph !== 540 ? `-${ph}p` : ''}${intra ? '-intra' : ''}`
    const name = derived ? `${key}-${derivedKey({ spec: derived, startUs: derived.startUs, endUs: derived.endUs })}` : kind === 'proxy' ? proxyName : key
    const outputPath = join(kind === 'proxy' ? proxyDir() : cacheSubdir(dir), `${name}.${ext}`)
    // Reuse a queued/running job for the same output.
    for (const j of this.jobs.values()) if (j.outputPath === outputPath && (j.state === 'queued' || j.state === 'running')) return j
    const job: MediaJob = { id: `job_${++this.seq}`, kind, path, outputPath, state: 'queued', progress: 0, ...(derived ? { derived } : {}), ...(intra ? { intra } : {}) }
    this.jobs.set(job.id, job)
    if (await exists(outputPath)) {
      // A finished derived file records where its time 0 is (written next to it).
      if (derived) {
        const meta = await readJson(`${outputPath}.json`)
        if (meta && typeof meta.fileStartUs === 'number') {
          job.derived = { ...derived, fileStartUs: meta.fileStartUs }
          this.update(job, { state: 'done', progress: 1 })
          return job
        }
      } else {
        this.update(job, { state: 'done', progress: 1 })
        return job
      }
    }
    this.queue.push({ job, videoPlayable: !!opts.videoPlayable, proxyHeight: ph, intra })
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
    const { job, videoPlayable, proxyHeight: ph, intra } = next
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
      } else if (job.kind === 'derived' && job.derived) {
        const d = job.derived
        const fpsOut = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,r_frame_rate', '-of', 'csv=p=0', job.path], { timeoutMs: 30_000 }).catch(() => '')
        const fps = parseFps(fpsOut) ?? 30
        let lastEmit = 0
        const fileStartUs = await renderDerived(job.path, tmp, d, { startUs: d.startUs, endUs: d.endUs, frameDurUs: 1e6 / fps }, {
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
        await writeFile(`${job.outputPath}.json`, JSON.stringify({ fileStartUs, ...d }))
        await rename(tmp, job.outputPath)
        job.derived = { ...d, fileStartUs }
      } else {
        const durOut = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', job.path], { timeoutMs: 30_000 }).catch(() => '0')
        const durUs = Math.max(1, Number(durOut.trim()) * 1e6 || 1)
        const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-i', job.path, ...jobArgs(job.kind, mediaKind, { videoPlayable, proxyHeight: ph, intra }), tmp]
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

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** Frame rate from ffprobe "num/den" lines (first usable). */
export function parseFps(text: string): number | null {
  for (const part of text.split(/[\n,]/)) {
    const m = /^\s*(\d+)\/(\d+)\s*$/.exec(part)
    if (m && Number(m[2]) > 0 && Number(m[1]) > 0) {
      const f = Number(m[1]) / Number(m[2])
      if (f > 0 && f <= 1000) return f
    }
  }
  return null
}

/** Validate a derived job request from the renderer. */
export function checkDerivedSpec(d: unknown): DerivedJobSpec {
  const o = (d ?? {}) as Record<string, unknown>
  const startUs = Number(o.startUs)
  const endUs = Number(o.endUs)
  if (!Number.isFinite(startUs) || !Number.isFinite(endUs) || startUs < 0 || endUs <= startUs) throw new Error('Invalid span')
  const denoise = o.denoise === undefined ? undefined : isDenoiseLevel(o.denoise) ? o.denoise : null
  if (denoise === null) throw new Error('Invalid noise reduction level')
  const flowFps = o.flowFps === undefined ? undefined : Number(o.flowFps)
  if (flowFps !== undefined && !(Number.isFinite(flowFps) && flowFps >= 1 && flowFps <= 240)) throw new Error('Invalid frame rate')
  const deflicker = o.deflicker === undefined ? undefined : isDenoiseLevel(o.deflicker) ? o.deflicker : null
  if (deflicker === null) throw new Error('Invalid deflicker level')
  if (!denoise && !flowFps && !deflicker) throw new Error('Nothing to render')
  return { startUs: Math.round(startUs), endUs: Math.round(endUs), ...(deflicker ? { deflicker } : {}), ...(denoise ? { denoise } : {}), ...(flowFps ? { flowFps } : {}) }
}
