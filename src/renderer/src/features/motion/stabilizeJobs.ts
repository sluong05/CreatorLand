/**
 * Stabilization analysis jobs, by clip. Lives outside the properties panel so
 * a job keeps running (and lands on its clip) when the selection changes.
 */
import { create } from 'zustand'
import { exportSourcePath } from '@core/model/mediaPaths'
import { clipSourceSpan, setStabilizeAnalysis } from '@core/stabilize/stabilizeOps'
import { snapToFrameGrid } from '@core/stabilize/stabilize'
import type { Id, VideoClip } from '@core/model/types'
import type { StabilizeEvent } from '@shared/ipc'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'

export interface StabilizeJobState {
  id: string | null
  progress: number
}

export const useStabilizeJobs = create<{ jobs: Record<Id, StabilizeJobState> }>()(() => ({ jobs: {} }))

const clipOfJob = new Map<string, Id>()

function setJob(clipId: Id, j: StabilizeJobState | null) {
  useStabilizeJobs.setState((s) => {
    const jobs = { ...s.jobs }
    if (j) jobs[clipId] = j
    else delete jobs[clipId]
    return { jobs }
  })
}

let subscribed = false
function subscribe() {
  if (subscribed) return
  subscribed = true
  api.stabilize.onEvent(handle)
}

// Events that arrive before start() has returned the job id (e.g. an instant cache hit) wait here.
const early = new Map<string, StabilizeEvent>()

function handle(e: StabilizeEvent) {
  {
    const clipId = clipOfJob.get(e.id)
    if (!clipId) {
      early.set(e.id, e)
      return
    }
    if (e.state === 'running') {
      setJob(clipId, { id: e.id, progress: e.progress })
      return
    }
    clipOfJob.delete(e.id)
    setJob(clipId, null)
    if (e.state === 'done' && e.analysis) {
      const p = editorStore.getState().project
      if (p.clips[clipId]?.type !== 'video') return
      const r = editorStore.getState().apply('Stabilize', (d) => setStabilizeAnalysis(d, clipId, e.analysis!))
      if (!r.ok) toast(r.error, 'error')
    } else if (e.state === 'error') toast(e.error ?? 'Stabilization failed', 'error')
  }
}

/** Analyse the camera motion of what the clip shows; the result is stored on the clip when done. */
export async function startStabilizeAnalysis(clipId: Id): Promise<void> {
  subscribe()
  if (useStabilizeJobs.getState().jobs[clipId]) return
  const p = editorStore.getState().project
  const clip = p.clips[clipId] as VideoClip | undefined
  const media = clip ? p.media[clip.mediaId] : undefined
  if (!clip || clip.type !== 'video' || !media) return
  const rot = media.rotation === 90 || media.rotation === 270
  const span = clipSourceSpan(clip, media)
  // A little margin so small trims don't need a new analysis.
  const fps = media.fps || p.settings.fps
  // On the source's frame grid, so each analysed frame is exactly one decoded frame.
  const fromSec = snapToFrameGrid(Math.max(0, span.start / 1e6 - 0.5), fps)
  const toSec = Math.min(media.duration / 1e6 || Infinity, span.end / 1e6 + 0.5)
  setJob(clipId, { id: null, progress: 0 })
  const r = await api.stabilize.start(exportSourcePath(media), {
    fromSec,
    toSec: Math.max(toSec, fromSec + 0.1),
    width: (rot ? media.height : media.width) ?? 1920,
    height: (rot ? media.width : media.height) ?? 1080,
    fps
  })
  if (!r.ok) {
    setJob(clipId, null)
    toast(r.error, 'error')
    return
  }
  clipOfJob.set(r.value.id, clipId)
  setJob(clipId, { id: r.value.id, progress: 0 })
  const ev = early.get(r.value.id)
  early.delete(r.value.id)
  if (ev) handle(ev)
}

export function cancelStabilizeAnalysis(clipId: Id): void {
  const j = useStabilizeJobs.getState().jobs[clipId]
  if (j?.id) void api.stabilize.cancel(j.id)
}
