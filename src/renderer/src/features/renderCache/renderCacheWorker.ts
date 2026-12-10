/**
 * Render cache worker (PF-006): runs in a hidden window main opens per job
 * (`index.html#render-cache=<jobId>`). Draws each requested segment's frames
 * with the export renderer (`createExportRenderer`: exact frames, the same
 * compositor / text / effects code as the preview and the export) and streams
 * them to main, which stores each segment as a short H.264 file the preview
 * plays instead of compositing live (see features/renderCache/renderCacheStore.ts).
 */
import { cacheFrameTime } from '@core/render/renderCache'
import type { Project } from '@core/model/types'
import { api } from '../../platform/api'
import { createExportRenderer } from '../preview/render/frameRenderer'

/** Frames on their way to FFmpeg while the next one renders. */
const FRAMES_IN_FLIGHT = 3

export function renderCacheWorkerJobId(hash = location.hash): string | null {
  const m = /^#render-cache=([0-9a-f-]{36})$/.exec(hash)
  return m ? m[1] : null
}

export async function runRenderCacheWorker(jobId: string): Promise<void> {
  const w = api.renderCache.worker
  try {
    const init = await w.init(jobId)
    if (!init) return
    const project = init.project as Project
    await document.fonts?.ready
    const r = createExportRenderer(project, init.scale, { sequentialVideo: true })
    try {
      const size = { width: r.canvas.width, height: r.canvas.height }
      for (const seg of init.segments) {
        const begun = await w.begin(jobId, seg.key, seg.frames, size)
        if (begun === 'skip') continue
        if (!begun) return
        const inFlight: Promise<boolean>[] = []
        for (let i = 0; i < seg.frames; i++) {
          const px = await r.renderAt(project, cacheFrameTime(seg.startFrame + i, init.fps))
          const sent = w.frame(jobId, new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength))
          sent.catch(() => undefined)
          inFlight.push(sent)
          if (inFlight.length >= FRAMES_IN_FLIGHT && !(await inFlight.shift()!)) return
        }
        for (const p of inFlight) if (!(await p)) return
        if (!(await w.end(jobId))) return
      }
      await w.done(jobId)
    } finally {
      r.dispose()
    }
  } catch (err) {
    await w.fail(jobId, err instanceof Error ? err.message : String(err)).catch(() => undefined)
  }
}
