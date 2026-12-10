/**
 * Render cache IPC (PF-006 preview renders, EX-029 export window reuse).
 * Handlers: src/main/render/ipc.ts; bridge: preload `window.creatorland.renderCache`.
 * Keys come from core/render/renderCache.ts (content hashes, 32 hex digits).
 */

export const RENDER_CACHE_IPC = {
  start: 'renderCache:start',
  cancel: 'renderCache:cancel',
  lookup: 'renderCache:lookup',
  status: 'renderCache:status',
  event: 'renderCache:event',
  workerInit: 'renderCache:workerInit',
  workerBegin: 'renderCache:workerBegin',
  workerFrame: 'renderCache:workerFrame',
  workerEnd: 'renderCache:workerEnd',
  workerDone: 'renderCache:workerDone',
  workerFail: 'renderCache:workerFail'
} as const

/** One segment to render into the preview cache. */
export interface RenderCacheSegmentRequest {
  key: string
  /** First frame on the export grid (core/render/renderCache.ts cacheFrameTime) and frame count. */
  startFrame: number
  frames: number
}

export interface RenderCacheStartRequest {
  /** Project snapshot exactly as the preview shows it. */
  project: unknown
  fps: number
  /** Render scale (core/render/renderCache.ts previewCacheScale). */
  scale: number
  segments: RenderCacheSegmentRequest[]
}

export interface RenderCacheWorkerInit {
  jobId: string
  project: unknown
  fps: number
  scale: number
  segments: RenderCacheSegmentRequest[]
}

export type RenderCacheJobState = 'running' | 'done' | 'cancelled' | 'failed'

export interface RenderCacheEvent {
  jobId: string
  state: RenderCacheJobState
  /** Segments finished (rendered or already cached) / requested. */
  segmentsDone: number
  segmentsTotal: number
  framesDone: number
  framesTotal: number
  /** Keys whose files now exist (finished since the last event). */
  ready: { key: string; path: string }[]
  error?: string
  /** Frames rendered per second of this job (wall clock). */
  fps?: number
}

export interface RenderCacheStatus {
  /** The running job, if any. */
  job: RenderCacheEvent | null
  /** Bytes / files of the preview and export caches and their caps. */
  preview: { bytes: number; files: number; capBytes: number }
  export: { bytes: number; files: number; capBytes: number }
}

export interface RenderCacheApi {
  /** Render these segments in a hidden worker window (cancels a running job first). */
  start(req: RenderCacheStartRequest): Promise<{ ok: true; jobId: string } | { ok: false; error: string }>
  cancel(jobId?: string): Promise<boolean>
  /** Which of these preview keys have a finished file (key → absolute path). */
  lookup(keys: string[]): Promise<Record<string, string>>
  status(): Promise<RenderCacheStatus>
  onEvent(cb: (e: RenderCacheEvent) => void): () => void
  /** Used only by the hidden render-cache worker window; main checks the sender. */
  worker: {
    init(jobId: string): Promise<RenderCacheWorkerInit | null>
    /** 'skip' = this key is already cached (go on with the next segment); false = cancelled. */
    begin(jobId: string, key: string, frames: number, size: { width: number; height: number }): Promise<boolean | 'skip'>
    frame(jobId: string, data: Uint8Array): Promise<boolean>
    end(jobId: string): Promise<boolean>
    done(jobId: string): Promise<void>
    fail(jobId: string, message: string): Promise<void>
  }
}
