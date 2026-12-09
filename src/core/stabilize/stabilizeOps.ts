/** Edits for clip stabilization (run inside editorStore.apply). */
import { sourceTimeAt } from '../composition/resolve'
import type { Micros } from '../model/time'
import type { Id, MediaAsset, Project, RollingShutter, StabilizeAnalysis, StabilizeLevel, VideoClip } from '../model/types'
import { MAX_READOUT_MS } from './rollingShutter'
import { analysisSpan } from './stabilize'

function videoClip(p: Project, id: Id): VideoClip {
  const c = p.clips[id]
  if (!c || c.type !== 'video') throw new Error('Select a video clip to stabilize')
  return c
}

/** Source span (µs) the clip shows, regardless of speed, reverse or ramps. */
export function clipSourceSpan(clip: VideoClip, media?: MediaAsset): { start: Micros; end: Micros } {
  const a = sourceTimeAt(clip, clip.start, media)
  const b = sourceTimeAt(clip, clip.start + Math.max(0, clip.duration - 1), media)
  return { start: Math.min(a, b), end: Math.max(a, b) }
}

/** True when the clip's analysis is missing or doesn't cover what the clip now shows (e.g. after trimming out). */
export function stabilizeNeedsAnalysis(clip: VideoClip, media?: MediaAsset): boolean {
  const a = clip.stabilization?.analysis
  if (!a) return true
  const need = clipSourceSpan(clip, media)
  const have = analysisSpan(a)
  const slack = Math.round(1.5e6 / a.fps)
  return need.start < have.start - slack || need.end > have.end + slack
}

export function setStabilizeLevel(p: Project, clipId: Id, level: StabilizeLevel): void {
  const c = videoClip(p, clipId)
  if (level === 'off' && !c.stabilization) return
  c.stabilization = { ...c.stabilization, level, analysis: c.stabilization?.analysis ?? null }
}

/** Rolling-shutter correction: 'auto', 'off' or a readout time in ms. */
export function setRollingShutter(p: Project, clipId: Id, value: RollingShutter): void {
  const c = videoClip(p, clipId)
  if (!c.stabilization) throw new Error('Stabilize the clip first')
  c.stabilization.rollingShutter = typeof value === 'number' ? Math.max(0, Math.min(MAX_READOUT_MS, Math.round(value * 10) / 10)) : value
}

export function setStabilizeAnalysis(p: Project, clipId: Id, analysis: StabilizeAnalysis): void {
  const c = videoClip(p, clipId)
  c.stabilization = { ...c.stabilization, level: c.stabilization?.level && c.stabilization.level !== 'off' ? c.stabilization.level : 'recommended', analysis }
}

export function clearStabilization(p: Project, clipId: Id): void {
  videoClip(p, clipId).stabilization = null
}
