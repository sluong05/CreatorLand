/** IPC for beat detection, multi-camera audio sync, motion tracking and stabilization analysis. */
import { ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { IPC, type AngleSyncResult, type Result, type StabilizeEvent, type StabilizeRequest, type TrackingEvent, type TrackingRequest } from '../../shared/ipc'
import { cacheDir } from '../services/appPaths'
import { analyzeStabilization, type StabilizeControl } from './stabilize'
import type { BeatAnalysis } from '../../core/model/types'
import { isAllowed } from '../media/pathPolicy'
import { analyzeBeats, syncByAudio } from './audioAnalysis'
import { frameImage, TrackingJob } from './tracking'
import { PlayerTrackingJob } from './playerTracking'
import { analyzeBall, type BallControl } from './ballTracking'

const err = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) })
const jobs = new Map<string, { cancel(): void }>()
let nextId = 1

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null)

export function validateTrackingRequest(v: unknown): TrackingRequest | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const reg = r.region as Record<string, unknown> | undefined
  const fromSec = num(r.fromSec, 0, 1e7)
  const toSec = num(r.toSec, 0, 1e7)
  const pickSec = num(r.pickSec, 0, 1e7)
  const width = num(r.width, 2, 20000)
  const height = num(r.height, 2, 20000)
  const fps = num(r.fps, 1, 240)
  if (fromSec == null || toSec == null || pickSec == null || width == null || height == null || fps == null || !reg) return null
  const mode = r.mode === 'player' || r.mode === 'ball' ? r.mode : 'region'
  const x = num(reg.x, 0, 1)
  const y = num(reg.y, 0, 1)
  // Player mode may pass a bare click (size 0) and lets the tracker find the player.
  const w = num(reg.w, mode !== 'region' ? 0 : 0.002, 1)
  const h = num(reg.h, mode !== 'region' ? 0 : 0.002, 1)
  if (x == null || y == null || w == null || h == null || toSec <= fromSec || pickSec < fromSec || pickSec > toSec) return null
  return { fromSec, toSec, pickSec, width, height, fps, region: { x, y, w, h }, ...(mode !== 'region' ? { mode } : {}), ...(r.forwardOnly === true ? { forwardOnly: true } : {}) }
}

export function validateStabilizeRequest(v: unknown): StabilizeRequest | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const fromSec = num(r.fromSec, 0, 1e7)
  const toSec = num(r.toSec, 0, 1e7)
  const width = num(r.width, 16, 20000)
  const height = num(r.height, 16, 20000)
  const fps = num(r.fps, 1, 480)
  if (fromSec == null || toSec == null || width == null || height == null || fps == null || toSec <= fromSec) return null
  return { fromSec, toSec, width, height, fps }
}

/** Ball tracking in a worker thread (the built app), or inline (unit tests / dev without the worker file). */
function startBall(src: string, req: TrackingRequest, send: (ev: Omit<TrackingEvent, 'id'>) => void): () => void {
  const workerFile = join(__dirname, 'ball-worker.js')
  if (existsSync(workerFile)) {
    const w = new Worker(workerFile, { workerData: { src, req } })
    let finished = false
    w.on('message', (m: { type: string; progress?: number; samples?: TrackingEvent['samples']; error?: string }) => {
      if (m.type === 'progress') send({ state: 'running', progress: m.progress ?? 0, samples: [] })
      else {
        finished = true
        if (m.type === 'done') send({ state: 'done', progress: 1, samples: m.samples ?? [] })
        else send({ state: m.type === 'cancelled' ? 'cancelled' : 'error', progress: 0, samples: [], error: m.error })
        void w.terminate()
      }
    })
    w.on('error', (e) => {
      if (!finished) send({ state: 'error', progress: 0, samples: [], error: e.message })
      finished = true
    })
    return () => w.postMessage('cancel')
  }
  const ctl: BallControl = { cancelled: false, proc: null }
  analyzeBall(src, req, (progress) => send({ state: 'running', progress, samples: [] }), ctl).then(
    (samples) => send({ state: 'done', progress: 1, samples }),
    (e) => send({ state: ctl.cancelled ? 'cancelled' : 'error', progress: 0, samples: [], error: e instanceof Error ? e.message : String(e) })
  )
  return () => {
    ctl.cancelled = true
    ctl.proc?.kill('SIGKILL')
  }
}

const stabJobs = new Map<string, () => void>()

/** Run the analysis in a worker thread (the built app), or inline (unit tests / dev without the worker file). */
function startStabilize(src: string, req: StabilizeRequest, send: (ev: Omit<StabilizeEvent, 'id'>) => void): () => void {
  const workerFile = join(__dirname, 'stabilize-worker.js')
  if (existsSync(workerFile)) {
    const w = new Worker(workerFile, { workerData: { src, req, cacheDir: cacheDir() } })
    let finished = false
    w.on('message', (m: { type: string; progress?: number; analysis?: StabilizeEvent['analysis']; cached?: boolean; error?: string }) => {
      if (m.type === 'progress') send({ state: 'running', progress: m.progress ?? 0 })
      else {
        finished = true
        if (m.type === 'done') send({ state: 'done', progress: 1, analysis: m.analysis, cached: m.cached })
        else send({ state: m.type === 'cancelled' ? 'cancelled' : 'error', progress: 0, error: m.error })
        void w.terminate()
      }
    })
    w.on('error', (e) => {
      if (!finished) send({ state: 'error', progress: 0, error: e.message })
      finished = true
    })
    return () => w.postMessage('cancel')
  }
  const ctl: StabilizeControl = { cancelled: false, proc: null }
  analyzeStabilization(src, req, (progress) => send({ state: 'running', progress }), ctl).then(
    (r) => send({ state: 'done', progress: 1, analysis: r.analysis, cached: r.cached }),
    (e) => send({ state: ctl.cancelled ? 'cancelled' : 'error', progress: 0, error: e instanceof Error ? e.message : String(e) })
  )
  return () => {
    ctl.cancelled = true
    ctl.proc?.kill('SIGKILL')
  }
}

export function registerAnalysisIpc(): void {
  ipcMain.handle(IPC.stabilizeStart, (e, path: unknown, req: unknown): Result<{ id: string }> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    const r = validateStabilizeRequest(req)
    if (!r) return { ok: false, error: 'Invalid stabilization request' }
    const id = `stab_${nextId++}`
    const wc = e.sender
    const cancel = startStabilize(path, r, (ev) => {
      if (ev.state !== 'running') stabJobs.delete(id)
      if (!wc.isDestroyed()) wc.send(IPC.stabilizeProgress, { id, ...ev })
    })
    stabJobs.set(id, cancel)
    return { ok: true, value: { id } }
  })

  ipcMain.handle(IPC.stabilizeCancel, (_e, id: unknown) => {
    if (typeof id === 'string') stabJobs.get(id)?.()
  })

  ipcMain.handle(IPC.analysisBeats, async (_e, path: unknown): Promise<Result<BeatAnalysis>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: await analyzeBeats(path) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.analysisSyncAngles, async (_e, paths: unknown): Promise<Result<AngleSyncResult[]>> => {
    if (!Array.isArray(paths) || paths.length < 2 || paths.length > 16 || !paths.every((p) => typeof p === 'string' && isAllowed(p)))
      return { ok: false, error: 'Pick 2 to 16 imported files' }
    try {
      return { ok: true, value: await syncByAudio(paths as string[]) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.trackingFrame, async (_e, path: unknown, sec: unknown): Promise<Result<string>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    const s = num(sec, 0, 1e7)
    if (s == null) return { ok: false, error: 'Invalid time' }
    try {
      return { ok: true, value: await frameImage(path, s) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.trackingStart, (e, path: unknown, req: unknown): Result<{ id: string }> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    const r = validateTrackingRequest(req)
    if (!r) return { ok: false, error: 'Invalid tracking request' }
    const id = `trk_${nextId++}`
    const wc = e.sender
    const send = (ev: TrackingEvent) => {
      if (!wc.isDestroyed()) wc.send(IPC.trackingProgress, ev)
    }
    if (r.mode === 'ball') {
      const cancel = startBall(path, r, (ev) => {
        if (ev.state !== 'running') jobs.delete(id)
        send({ id, ...ev })
      })
      jobs.set(id, { cancel })
      return { ok: true, value: { id } }
    }
    if (r.mode === 'player') {
      const pj = new PlayerTrackingJob(path, r)
      jobs.set(id, pj)
      let region: TrackingEvent['region']
      pj.run((p) => {
        region = p.region
        send({ id, state: 'running', progress: p.progress, samples: p.samples.slice(-1), region })
      })
        .then(
          (res) => send({ id, state: 'done', progress: 1, samples: res.samples, region: res.region }),
          (ex) => send({ id, state: pj.cancelled ? 'cancelled' : 'error', progress: 0, samples: [], region, error: ex instanceof Error ? ex.message : String(ex) })
        )
        .finally(() => jobs.delete(id))
      return { ok: true, value: { id } }
    }
    const job = new TrackingJob(path, r)
    jobs.set(id, job)
    job
      .run((p) => send({ id, state: 'running', progress: p.progress, samples: p.samples.slice(-1) }))
      .then(
        (samples) => send({ id, state: 'done', progress: 1, samples }),
        (ex) => send({ id, state: job.cancelled ? 'cancelled' : 'error', progress: 0, samples: [], error: ex instanceof Error ? ex.message : String(ex) })
      )
      .finally(() => jobs.delete(id))
    return { ok: true, value: { id } }
  })

  ipcMain.handle(IPC.trackingCancel, (_e, id: unknown) => {
    if (typeof id === 'string') jobs.get(id)?.cancel()
  })
}
