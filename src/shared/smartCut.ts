/**
 * Shared types for speech-driven editing (remove silences, transcript cuts)
 * and scene detection. Main measures; the renderer decides what to cut (pure
 * core: core/audio/silence.ts, core/ai/scenes.ts) and applies it as one
 * undoable edit.
 */
import type { Result } from './ipc'

export const SMART_CUT_IPC = {
  /** Speech-band level per 20 ms frame of a file's audio (dBFS, 0.1 dB steps). */
  levels: 'smartCut:levels',
  /** Scene-change scores over a source span (cached per file + span). */
  scenes: 'smartCut:scenes',
  cancelScenes: 'smartCut:cancelScenes',
  /** main -> renderer: scene detection progress */
  sceneProgress: 'smartCut:sceneProgress'
} as const

/** A frame's scene-change score: SOURCE µs and score 0..1 (only noticeable scores are returned). */
export interface SceneScoreDto {
  t: number
  score: number
}

export interface SceneRequest {
  /** Caller-chosen id, used to cancel and to match progress events. */
  requestId: string
  path: string
  /** Source span in µs. */
  start: number
  duration: number
}

export interface SceneProgress {
  requestId: string
  progress: number
}

export interface SmartCutApi {
  /** Speech-band levels (dBFS per 20 ms frame) of the whole file's audio. */
  levels(path: string): Promise<Result<number[]>>
  /** Scene-change scores over [start, start + duration) of the file (µs). Cancelled requests fail with "Cancelled". */
  scenes(req: SceneRequest): Promise<Result<SceneScoreDto[]>>
  cancelScenes(requestId: string): Promise<boolean>
  onSceneProgress(cb: (p: SceneProgress) => void): () => void
}
