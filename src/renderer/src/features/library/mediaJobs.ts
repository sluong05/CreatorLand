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

interface JobsState {
  /** Latest job per `${kind}:${path}`. */
  jobs: Record<string, MediaJob>
}

export const useMediaJobs = create<JobsState>()(() => ({ jobs: {} }))

export const jobKey = (kind: MediaJobKind, path: string) => `${kind}:${path}`

function applyFinished(job: MediaJob): void {
  const st = editorStore.getState()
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
    const prev = useMediaJobs.getState().jobs[jobKey(job.kind, job.path)]
    useMediaJobs.setState((s) => ({ jobs: { ...s.jobs, [jobKey(job.kind, job.path)]: job } }))
    if (job.state === 'done' && prev?.state !== 'done') applyFinished(job)
    if (job.state === 'failed') toast(`${job.kind === 'proxy' ? 'Proxy' : job.kind === 'reverse' ? 'Reversed preview' : 'Conversion'} failed for ${job.path.split(/[\\/]/).pop()}: ${job.error ?? 'unknown error'}`, 'error')
  })
}

export async function startMediaJob(kind: MediaJobKind, asset: Pick<MediaAsset, 'path' | 'kind' | 'videoCodec'>, opts: { videoPlayable?: boolean } = {}): Promise<void> {
  ensureJobSubscription()
  const r = await api.media.startJob(kind, asset.path, opts)
  if (!r.ok) {
    toast(r.error, 'error')
    return
  }
  useMediaJobs.setState((s) => ({ jobs: { ...s.jobs, [jobKey(kind, asset.path)]: r.value } }))
  if (r.value.state === 'done') applyFinished(r.value)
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
