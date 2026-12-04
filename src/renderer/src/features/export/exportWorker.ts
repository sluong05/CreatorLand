/**
 * The export worker: runs in a hidden window main opens per job
 * (`index.html#export-worker=<jobId>`). It renders frames with the SAME
 * FrameRenderer / compositor / text code as the preview (`createExportRenderer`
 * → `renderExact`, which awaits exact video seeks) and mixes audio with the
 * preview's own offline mixer (`mixAudioOffline`), then streams both to main,
 * which encodes with FFmpeg. See docs/ARCHITECTURE.md §5.2.
 *
 * Speed: video is decoded sequentially with WebCodecs (each source frame once,
 * see preview/render/sequentialVideo.ts) and up to FRAMES_IN_FLIGHT frames are
 * on their way to FFmpeg while the next one renders.
 */
import type { Project } from '@core/model/types'
import { AUDIO_CHUNK_US, frameOffsetUs, MIX_SAMPLE_RATE, type ExportWorkerInit } from '@shared/export'
import { api } from '../../platform/api'
import { mixAudioOffline } from '../audio/audioEngine'
import { createExportRenderer } from '../preview/render/frameRenderer'

/** Frames sent to main but not yet accepted by FFmpeg while the next frame renders. */
const FRAMES_IN_FLIGHT = 3

/** localStorage switch to export with exact seeks instead of sequential decoding (diagnostics, A/B tests). */
export const SEQUENTIAL_OFF_KEY = 'creatorland.export.sequentialOff'

function sequentialEnabled(): boolean {
  try {
    return localStorage.getItem(SEQUENTIAL_OFF_KEY) !== '1'
  } catch {
    return true
  }
}

export function exportWorkerJobId(hash = location.hash): string | null {
  const m = /^#export-worker=([0-9a-f-]{36})$/.exec(hash)
  return m ? m[1] : null
}

/** Interleave a stereo AudioBuffer into float32 frames, padded/truncated to `frames`. */
export function interleave(buf: AudioBuffer, frames: number): Float32Array {
  const out = new Float32Array(frames * 2)
  const l = buf.getChannelData(0)
  const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l
  const n = Math.min(frames, buf.length)
  for (let i = 0; i < n; i++) {
    out[2 * i] = l[i]
    out[2 * i + 1] = r[i]
  }
  return out
}

async function mixAudio(init: ExportWorkerInit, project: Project): Promise<boolean> {
  const w = api.export.worker
  const chunkFrames = (AUDIO_CHUNK_US * MIX_SAMPLE_RATE) / 1e6
  for (let done = 0; done < init.plan.audioFrames; done += chunkFrames) {
    const frames = Math.min(chunkFrames, init.plan.audioFrames - done)
    const from = init.plan.start + (done / chunkFrames) * AUDIO_CHUNK_US
    const to = from + Math.ceil((frames * 1e6) / MIX_SAMPLE_RATE)
    const buf = await mixAudioOffline(project, from, to)
    const data = interleave(buf, frames)
    if (!(await w.audio(init.jobId, new Uint8Array(data.buffer)))) return false
  }
  return true
}

export async function runExportWorker(jobId: string): Promise<void> {
  const w = api.export.worker
  try {
    const init = await w.init(jobId)
    if (!init) return
    const project = init.project as Project
    // Text is measured/drawn with the same fonts as the preview; wait until they're loaded.
    await document.fonts?.ready
    if (init.plan.hasAudio && !(await mixAudio(init, project))) return
    if (!init.plan.hasVideo) {
      await w.begin(jobId, null)
      await w.finish(jobId)
      return
    }
    const r = createExportRenderer(project, init.plan.renderScale, { sequentialVideo: sequentialEnabled() })
    try {
      if (!(await w.begin(jobId, { width: r.canvas.width, height: r.canvas.height }))) return
      // IPC messages arrive in order, so frames reach FFmpeg in order even with several in flight.
      const inFlight: Promise<boolean>[] = []
      for (let i = 0; i < init.plan.frames; i++) {
        const t = init.plan.start + frameOffsetUs(i, init.plan.fps)
        const px = await r.renderAt(project, t)
        const sent = w.frame(jobId, new Uint8Array(px.data.buffer, px.data.byteOffset, px.data.byteLength))
        sent.catch(() => undefined) // awaited below; avoid an unhandled rejection if we stop early
        inFlight.push(sent)
        if (inFlight.length >= FRAMES_IN_FLIGHT && !(await inFlight.shift()!)) return
      }
      for (const p of inFlight) if (!(await p)) return
      console.info(`[export] video frames: ${r.renderer.stats.sequential} decoded sequentially, ${r.renderer.stats.seeked} by seeking`)
    } finally {
      r.dispose()
    }
    await w.finish(jobId)
  } catch (err) {
    await w.fail(jobId, err instanceof Error ? err.message : String(err)).catch(() => undefined)
  }
}
