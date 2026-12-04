/** IPC for beat detection, multi-camera audio sync and motion tracking. */
import { ipcMain } from 'electron'
import { IPC, type AngleSyncResult, type Result, type TrackingEvent, type TrackingRequest } from '../../shared/ipc'
import type { BeatAnalysis } from '../../core/model/types'
import { isAllowed } from '../media/pathPolicy'
import { analyzeBeats, syncByAudio } from './audioAnalysis'
import { frameImage, TrackingJob } from './tracking'

const err = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) })
const jobs = new Map<string, TrackingJob>()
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
  const x = num(reg.x, 0, 1)
  const y = num(reg.y, 0, 1)
  const w = num(reg.w, 0.002, 1)
  const h = num(reg.h, 0.002, 1)
  if (x == null || y == null || w == null || h == null || toSec <= fromSec || pickSec < fromSec || pickSec > toSec) return null
  return { fromSec, toSec, pickSec, width, height, fps, region: { x, y, w, h } }
}

export function registerAnalysisIpc(): void {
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
    const job = new TrackingJob(path, r)
    jobs.set(id, job)
    const wc = e.sender
    const send = (ev: TrackingEvent) => {
      if (!wc.isDestroyed()) wc.send(IPC.trackingProgress, ev)
    }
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
