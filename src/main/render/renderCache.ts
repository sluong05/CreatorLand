/**
 * Preview render cache jobs (PF-006, KB-047).
 *
 * The editor asks for segments (content keys + frame spans, see
 * core/render/renderCache.ts). Main opens a hidden worker window
 * (`#render-cache=<jobId>`, the normal renderer bundle) that draws every frame
 * with the EXPORT renderer (`createExportRenderer`: exact seeks / sequential
 * decode, the same compositor as the preview) and streams RGBA here; FFmpeg
 * stores each segment as a short H.264 file the preview's <video> pool can
 * play (`<cache>/render/preview/<key>.mp4`). One job at a time: a new request
 * cancels the running one. Every worker call is checked against the job's
 * worker webContents.
 */
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { BrowserWindow, type WebContents } from 'electron'
import { RENDER_CACHE_IPC, type RenderCacheEvent, type RenderCacheSegmentRequest, type RenderCacheStatus, type RenderCacheWorkerInit } from '../../shared/renderCache'
import { isCacheKey } from '../../core/render/renderCache'
import { spawnFfmpeg } from '../services/ffmpeg'
import { previewSegmentArgs } from './args'
import { findRendered, pruneRenderCache, removeStalePartials, renderCacheCap, renderCachePath, renderCacheTempPath, renderCacheUsage } from './store'

export interface RendererEntry {
  preload: string
  load: (w: BrowserWindow, hash: string) => Promise<void>
}

/** Most segments one request may ask for (≈ 3 hours at 2 s each). */
const MAX_SEGMENTS = 6000
const MAX_SEGMENT_FRAMES = 1200

interface Job {
  id: string
  owner: WebContents
  project: unknown
  fps: number
  scale: number
  maxWidth: number
  maxHeight: number
  segments: RenderCacheSegmentRequest[]
  worker: BrowserWindow | null
  workerId: number | null
  state: RenderCacheEvent['state']
  error?: string
  segmentsDone: number
  framesDone: number
  framesTotal: number
  startedAt: number
  renderedFrames: number
  ready: { key: string; path: string }[]
  done: Set<string>
  current: { key: string; frames: number; written: number; width: number; height: number; tmp: string; proc: ChildProcess; exit: Promise<number | null>; stderr: string } | null
  lastEmit: number
}

export class RenderCacheManager {
  private job: Job | null = null
  private last: RenderCacheEvent | null = null

  constructor(private entry: RendererEntry) {
    try {
      removeStalePartials('preview')
    } catch {
      /* cache dir not ready: nothing stale */
    }
  }

  // ------------------------------------------------------------------ editor API

  async start(owner: WebContents, reqIn: unknown): Promise<string> {
    const req = reqIn as { project?: unknown; fps?: unknown; scale?: unknown; segments?: unknown }
    if (!req || typeof req !== 'object') throw new Error('Invalid render request')
    const fps = Number(req.fps)
    const scale = Number(req.scale)
    if (!Number.isFinite(fps) || fps < 1 || fps > 240) throw new Error('Invalid frame rate')
    if (!Number.isFinite(scale) || scale < 0.05 || scale > 1) throw new Error('Invalid render scale')
    const p = req.project as { settings?: { width?: unknown; height?: unknown } } | null
    const W = Number(p?.settings?.width)
    const H = Number(p?.settings?.height)
    if (!p || !Number.isInteger(W) || !Number.isInteger(H) || W < 2 || H < 2 || W > 16384 || H > 16384) throw new Error('Invalid project')
    if (!Array.isArray(req.segments) || req.segments.length < 1 || req.segments.length > MAX_SEGMENTS) throw new Error('Invalid segments')
    const seen = new Set<string>()
    const segments: RenderCacheSegmentRequest[] = []
    for (const s of req.segments as RenderCacheSegmentRequest[]) {
      if (!s || !isCacheKey(s.key) || !Number.isInteger(s.startFrame) || s.startFrame < 0 || !Number.isInteger(s.frames) || s.frames < 1 || s.frames > MAX_SEGMENT_FRAMES) throw new Error('Invalid segment')
      if (seen.has(s.key)) continue
      seen.add(s.key)
      segments.push({ key: s.key, startFrame: s.startFrame, frames: s.frames })
    }
    this.cancel()
    const job: Job = {
      id: randomUUID(),
      owner,
      project: req.project,
      fps,
      scale,
      maxWidth: Math.ceil(W * scale) + 2,
      maxHeight: Math.ceil(H * scale) + 2,
      segments,
      worker: null,
      workerId: null,
      state: 'running',
      segmentsDone: 0,
      framesDone: 0,
      framesTotal: segments.reduce((n, s) => n + s.frames, 0),
      startedAt: Date.now(),
      renderedFrames: 0,
      ready: [],
      done: new Set(),
      current: null,
      lastEmit: 0
    }
    this.job = job
    // Segments already on disk are ready at once (e.g. a range rendered before an undo).
    for (const s of segments) {
      const path = findRendered('preview', s.key)
      if (path) {
        job.done.add(s.key)
        job.segmentsDone++
        job.framesDone += s.frames
        job.ready.push({ key: s.key, path })
      }
    }
    if (job.segmentsDone === segments.length) {
      job.state = 'done'
      this.emit(job, true)
      this.job = null
      return job.id
    }
    this.emit(job, true)
    owner.once('destroyed', () => this.cancel(job.id))
    try {
      const win = new BrowserWindow({
        show: false,
        width: 320,
        height: 180,
        paintWhenInitiallyHidden: true,
        webPreferences: {
          preload: this.entry.preload,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          spellcheck: false,
          backgroundThrottling: false
        }
      })
      job.worker = win
      job.workerId = win.webContents.id
      win.webContents.on('render-process-gone', (_e, d) => this.finish(job, 'failed', `Render worker stopped (${d.reason})`))
      win.on('closed', () => {
        if (this.job === job && job.state === 'running') this.finish(job, 'failed', 'Render window closed')
      })
      await this.entry.load(win, `render-cache=${job.id}`)
    } catch (err) {
      this.finish(job, 'failed', err instanceof Error ? err.message : String(err))
    }
    return job.id
  }

  /** Cancel the running job (or only the given one). */
  cancel(jobId?: unknown): boolean {
    const job = this.job
    if (!job || (jobId != null && jobId !== job.id)) return false
    this.finish(job, 'cancelled')
    return true
  }

  lookup(keys: unknown): Record<string, string> {
    const out: Record<string, string> = {}
    if (!Array.isArray(keys)) return out
    for (const k of keys.slice(0, MAX_SEGMENTS)) {
      if (!isCacheKey(k)) continue
      const p = findRendered('preview', k)
      if (p) out[k] = p
    }
    return out
  }

  status(): RenderCacheStatus {
    const pv = renderCacheUsage('preview')
    const ex = renderCacheUsage('export')
    return {
      job: this.job ? this.event(this.job) : this.last,
      preview: { ...pv, capBytes: renderCacheCap('preview') },
      export: { ...ex, capBytes: renderCacheCap('export') }
    }
  }

  /** True while a job writes into the cache (Settings › Storage won't clear it then). */
  busy(): boolean {
    return !!this.job && this.job.state === 'running'
  }

  // ------------------------------------------------------------------ worker API

  private workerJob(sender: WebContents, jobId: unknown): Job | null {
    const job = this.job
    if (!job || job.id !== jobId || job.workerId !== sender.id) throw new Error('Not a render worker for this job')
    return job.state === 'running' ? job : null
  }

  workerInit(sender: WebContents, jobId: unknown): RenderCacheWorkerInit | null {
    const job = this.workerJob(sender, jobId)
    if (!job) return null
    return { jobId: job.id, project: job.project, fps: job.fps, scale: job.scale, segments: job.segments.filter((s) => !job.done.has(s.key)) }
  }

  workerBegin(sender: WebContents, jobId: unknown, key: unknown, frames: unknown, size: unknown): boolean | 'skip' {
    const job = this.workerJob(sender, jobId)
    if (!job) return false
    if (job.current) throw new Error('A segment is already open')
    const seg = job.segments.find((s) => s.key === key)
    if (!seg || job.done.has(seg.key) || frames !== seg.frames) throw new Error('Invalid segment')
    const existing = findRendered('preview', seg.key)
    if (existing) {
      this.segmentFinished(job, seg, existing)
      return 'skip'
    }
    const s = size as { width?: unknown; height?: unknown }
    const width = Number(s?.width)
    const height = Number(s?.height)
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width > job.maxWidth || height > job.maxHeight) throw new Error('Invalid frame size')
    const tmp = renderCacheTempPath('preview', seg.key)
    const proc = spawnFfmpeg(previewSegmentArgs(width, height, job.fps, tmp))
    const cur: NonNullable<Job['current']> = {
      key: seg.key,
      frames: seg.frames,
      written: 0,
      width,
      height,
      tmp,
      proc,
      stderr: '',
      exit: new Promise((resolve) => {
        proc.on('error', (err) => {
          cur.stderr += `\n${err.message}`
          resolve(-1)
        })
        proc.on('close', (code) => resolve(code))
      })
    }
    proc.stderr?.on('data', (d: Buffer) => {
      cur.stderr = (cur.stderr + d.toString()).slice(-2000)
    })
    proc.stdin?.on('error', () => undefined)
    job.current = cur
    return true
  }

  async workerFrame(sender: WebContents, jobId: unknown, data: unknown): Promise<boolean> {
    const job = this.workerJob(sender, jobId)
    if (!job) return false
    const cur = job.current
    const stdin = cur?.proc.stdin
    if (!cur || !stdin) throw new Error('No segment open')
    if (!(data instanceof Uint8Array) || data.byteLength !== cur.width * cur.height * 4 || cur.written >= cur.frames) throw new Error('Invalid frame')
    if (stdin.destroyed) throw new Error(`FFmpeg stopped: ${cur.stderr.slice(-300)}`)
    if (!stdin.write(data)) await Promise.race([once(stdin, 'drain'), cur.exit])
    cur.written++
    job.framesDone++
    job.renderedFrames++
    this.emit(job)
    return job.state === 'running'
  }

  async workerEnd(sender: WebContents, jobId: unknown): Promise<boolean> {
    const job = this.workerJob(sender, jobId)
    if (!job) return false
    const cur = job.current
    if (!cur) throw new Error('No segment open')
    cur.proc.stdin?.end()
    const code = await cur.exit
    job.current = null
    if (job.state !== 'running') {
      rmSync(cur.tmp, { force: true })
      return false
    }
    if (code !== 0 || cur.written !== cur.frames || !existsSync(cur.tmp)) {
      rmSync(cur.tmp, { force: true })
      this.finish(job, 'failed', `Could not store the render: ${cur.stderr.trim().slice(-300) || `FFmpeg exit ${code}`}`)
      return false
    }
    const final = renderCachePath('preview', cur.key)
    renameSync(cur.tmp, final)
    const seg = job.segments.find((s) => s.key === cur.key)!
    // Frames were counted as they arrived; segmentFinished adds them again for skipped ones only.
    job.framesDone -= seg.frames
    this.segmentFinished(job, seg, final)
    // Keep the cache within its cap, never dropping what this job made.
    pruneRenderCache('preview', new Set([...job.ready.map((r) => r.path), final]))
    return true
  }

  workerDone(sender: WebContents, jobId: unknown): void {
    const job = this.workerJob(sender, jobId)
    if (!job) return
    this.finish(job, job.segmentsDone >= job.segments.length ? 'done' : 'failed', job.segmentsDone >= job.segments.length ? undefined : 'Not every segment was rendered')
  }

  workerFail(sender: WebContents, jobId: unknown, message: unknown): void {
    const job = this.workerJob(sender, jobId)
    if (!job) return
    this.finish(job, 'failed', typeof message === 'string' ? message.slice(0, 500) : 'Render failed')
  }

  // ------------------------------------------------------------------ internals

  private segmentFinished(job: Job, seg: RenderCacheSegmentRequest, path: string): void {
    job.done.add(seg.key)
    job.segmentsDone++
    job.framesDone += seg.frames
    job.ready.push({ key: seg.key, path })
    this.emit(job, true)
  }

  private event(job: Job): RenderCacheEvent {
    const secs = (Date.now() - job.startedAt) / 1000
    return {
      jobId: job.id,
      state: job.state,
      segmentsDone: job.segmentsDone,
      segmentsTotal: job.segments.length,
      framesDone: job.framesDone,
      framesTotal: job.framesTotal,
      ready: job.ready.splice(0),
      ...(job.error ? { error: job.error } : {}),
      ...(secs > 0 && job.renderedFrames ? { fps: Math.round((job.renderedFrames / secs) * 10) / 10 } : {})
    }
  }

  private emit(job: Job, force = false): void {
    const now = Date.now()
    if (!force && now - job.lastEmit < 200) return
    job.lastEmit = now
    const ev = this.event(job)
    this.last = { ...ev, ready: [] }
    if (!job.owner.isDestroyed()) job.owner.send(RENDER_CACHE_IPC.event, ev)
  }

  private finish(job: Job, state: 'done' | 'cancelled' | 'failed', error?: string): void {
    if (job.state !== 'running') return
    job.state = state
    if (error) job.error = error
    const cur = job.current
    if (cur) {
      job.current = null
      cur.proc.kill('SIGKILL')
      void cur.exit.then(() => rmSync(cur.tmp, { force: true }))
    }
    const win = job.worker
    job.worker = null
    if (win && !win.isDestroyed()) win.destroy()
    if (this.job === job) this.job = null
    this.emit(job, true)
  }
}
