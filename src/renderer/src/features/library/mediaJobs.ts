/**
 * Renderer side of background media jobs (proxies, conversions). Tracks job
 * progress for the library UI and writes finished outputs into the project
 * with `patchMedia` (no undo step; it is generated data, not an edit).
 */
import { create } from 'zustand'
import type { MediaJob, MediaJobKind } from '@shared/ipc'
import type { MediaAsset, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { MP4_COPYABLE_VIDEO } from '@shared/mediaSupport'
import { addDerived, derivedKey, missingDerived, type DerivedRequest } from '@core/media/derivedVideo'
import { exportPath } from '../preview/render/mediaSource'
import { usePrefs } from '../settings/appPrefs'

interface JobsState {
  /** Latest job per `${kind}:${path}`. */
  jobs: Record<string, MediaJob>
}

export const useMediaJobs = create<JobsState>()(() => ({ jobs: {} }))

export const jobKey = (kind: MediaJobKind, path: string, derived?: DerivedRequest) => (derived ? `${kind}:${path}:${derivedKey(derived)}` : `${kind}:${path}`)

/** Store key of a job as reported by main. */
function keyOfJob(job: MediaJob): string {
  return job.derived ? jobKey(job.kind, job.path, { spec: job.derived, startUs: job.derived.startUs, endUs: job.derived.endUs }) : jobKey(job.kind, job.path)
}

function applyFinished(job: MediaJob): void {
  const st = editorStore.getState()
  if (job.kind === 'derived') {
    const d = job.derived
    if (!d || typeof d.fileStartUs !== 'number') return
    for (const m of Object.values(st.project.media)) {
      if (m.path !== job.path && m.convertedPath !== job.path) continue
      const entry = { path: job.outputPath, startUs: d.fileStartUs, endUs: d.endUs, ...(d.denoise ? { denoise: d.denoise } : {}), ...(d.flowFps ? { flowFps: d.flowFps } : {}), ...(d.deflicker ? { deflicker: d.deflicker } : {}) }
      st.patchMedia(m.id, { derived: addDerived(m.derived, entry) })
    }
    return
  }
  for (const m of Object.values(st.project.media)) {
    if (m.path !== job.path) continue
    if (job.kind === 'convert') st.patchMedia(m.id, { convertedPath: job.outputPath, conversionNote: undefined })
    else if (job.kind === 'reverse') st.patchMedia(m.id, { reversedPath: job.outputPath })
    else st.patchMedia(m.id, { proxyPath: job.outputPath })
  }
}

let subscribed = false
export function ensureJobSubscription(): void {
  if (subscribed) return
  subscribed = true
  api.media.onJob((job) => {
    const k = keyOfJob(job)
    const prev = useMediaJobs.getState().jobs[k]
    // Apply first: whoever waits on the job state then sees the media updated.
    if (job.state === 'done' && prev?.state !== 'done') applyFinished(job)
    useMediaJobs.setState((s) => ({ jobs: { ...s.jobs, [k]: job } }))
    if (job.state === 'failed') toast(`${job.kind === 'proxy' ? 'Proxy' : job.kind === 'reverse' ? 'Reversed preview' : job.kind === 'derived' ? 'Noise reduction / deflicker / smooth slow-mo render' : 'Conversion'} failed for ${job.path.split(/[\\/]/).pop()}: ${job.error ?? 'unknown error'}`, 'error')
  })
}

export async function startMediaJob(kind: MediaJobKind, asset: Pick<MediaAsset, 'path' | 'kind' | 'videoCodec'>, opts: { videoPlayable?: boolean; intra?: boolean } = {}): Promise<void> {
  ensureJobSubscription()
  // PF-003 proxy size from Settings; PF-017 all-intra proxies when asked (multicam angles) or chosen in Settings.
  const intra = kind === 'proxy' && (opts.intra ?? usePrefs.getState().proxyIntra)
  const r = await api.media.startJob(kind, asset.path, kind === 'proxy' ? { ...opts, intra, proxyHeight: usePrefs.getState().proxyResolution } : opts)
  if (!r.ok) {
    toast(r.error, 'error')
    return
  }
  useMediaJobs.setState((s) => ({ jobs: { ...s.jobs, [jobKey(kind, asset.path)]: r.value } }))
  if (r.value.state === 'done') applyFinished(r.value)
}

/** Derived renders already requested this session (key: media path + request). */
const derivedRequested = new Map<string, MediaJob>()

/** Forget requested derived renders (after the cache was cleared). */
export function forgetDerivedRequests(): void {
  derivedRequested.clear()
}

/**
 * Start the derived renders (noise reduction, optical-flow slow-mo) the
 * project's clips need and don't have yet. Cheap to call often; each render is
 * requested once per session (a cancelled one is asked for again only by
 * changing the clip's settings or calling `requestDerived`).
 */
export function ensureDerivedVideos(project: Project): void {
  const needed = new Set<string>()
  for (const { mediaId, req } of missingDerived(project)) {
    const m = project.media[mediaId]
    if (!m) continue
    const key = jobKey('derived', exportPath(m), req)
    needed.add(key)
    if (derivedRequested.has(key)) continue
    void requestDerived(m, req)
  }
  // Renders no clip needs any more (setting changed again, clip deleted): stop them.
  for (const [key] of derivedRequested) {
    if (needed.has(key)) continue
    const job = useMediaJobs.getState().jobs[key]
    if (job && (job.state === 'queued' || job.state === 'running')) {
      void api.media.cancelJob(job.id)
      derivedRequested.delete(key)
    }
  }
}

/** Start (or join) the derived render for one request; resolves with the job as main reports it. */
export async function requestDerived(asset: MediaAsset, req: DerivedRequest): Promise<MediaJob | null> {
  ensureJobSubscription()
  const path = exportPath(asset)
  const key = jobKey('derived', path, req)
  const r = await api.media.startJob('derived', path, { derived: { ...req.spec, startUs: req.startUs, endUs: req.endUs } })
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  derivedRequested.set(key, r.value)
  if (r.value.state === 'done') applyFinished(r.value)
  useMediaJobs.setState((s) => ({ jobs: { ...s.jobs, [key]: r.value } }))
  return r.value
}

/** The latest job for a clip's derived render (progress UI), or null. */
export function derivedJobFor(jobs: Record<string, MediaJob>, asset: MediaAsset | undefined, req: DerivedRequest | null): MediaJob | null {
  if (!asset || !req) return null
  return jobs[jobKey('derived', exportPath(asset), req)] ?? null
}

/**
 * Wait until every derived render the project needs is done (export). Starts
 * missing ones (including cancelled ones). `onProgress` gets 0..1 over all of them.
 * Resolves false if one failed or was cancelled.
 */
export async function awaitDerivedVideos(project: Project, onProgress?: (f: number, label: string) => void): Promise<boolean> {
  const need = missingDerived(project)
  if (!need.length) return true
  const keys: string[] = []
  for (const { mediaId, req } of need) {
    const m = project.media[mediaId]
    if (!m) continue
    const job = await requestDerived(m, req)
    if (!job) return false
    keys.push(jobKey('derived', exportPath(m), req))
  }
  return new Promise<boolean>((resolve) => {
    const check = (): boolean => {
      const jobs = keys.map((k) => useMediaJobs.getState().jobs[k])
      if (jobs.some((j) => !j || j.state === 'failed' || j.state === 'cancelled')) {
        resolve(false)
        return true
      }
      const done = jobs.filter((j) => j.state === 'done').length
      onProgress?.(jobs.reduce((a, j) => a + (j.state === 'done' ? 1 : j.progress), 0) / jobs.length, `Rendering noise reduction / smooth slow-mo (${done}/${jobs.length})`)
      if (done === jobs.length) {
        resolve(true)
        return true
      }
      return false
    }
    if (check()) return
    const unsub = useMediaJobs.subscribe(() => {
      if (check()) unsub()
    })
  })
}

export function cancelMediaJob(kind: MediaJobKind, path: string): void {
  const job = useMediaJobs.getState().jobs[jobKey(kind, path)]
  if (job) void api.media.cancelJob(job.id)
}

/** Whether a conversion can copy the video stream into its MP4 (only the container or audio needs converting). */
export function isVideoPlayable(codec?: string): boolean {
  return !!codec && MP4_COPYABLE_VIDEO.has(codec)
}

/** Media ids whose reversed preview copy was already requested this session. */
const reverseRequested = new Set<string>()

/**
 * Make sure every video used by a reversed clip has (or is getting) a reversed
 * preview copy, so live playback of the clip is smooth. Cheap to call often.
 */
export function ensureReversedPreviews(project: Project): void {
  for (const c of Object.values(project.clips)) {
    if (c.type !== 'video' || !c.reverse || c.freezeFrame) continue
    const m = project.media[c.mediaId]
    if (!m || m.missing || m.reversedPath || !m.hasVideo || reverseRequested.has(m.path)) continue
    reverseRequested.add(m.path)
    void startMediaJob('reverse', m)
  }
}
