/**
 * "Match first clip" for new projects (PR-008): while
 * `settings.matchFirstClip` is set, the first video/photo placed on the
 * timeline decides the canvas size (as displayed, rotation applied) and, for
 * video, the frame rate; then the flag is cleared so later clips change
 * nothing. Runs as an editor-store post-pass, so it is part of the same undo
 * step as the edit that added the clip.
 */
import type { Project } from '../model/types'
import { originalCanvasSize, setCanvasSize } from './canvasSize'

/** Standard rates a measured (often variable) frame rate snaps to, like the export dialog's snapFps. */
const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 119.88, 120]

export function snapProjectFps(fps: number): number | null {
  if (!(fps > 0) || !Number.isFinite(fps)) return null
  let best = RATES[0]
  for (const r of RATES) if (Math.abs(r - fps) < Math.abs(best - fps)) best = r
  return Math.abs(best - fps) / best <= 0.03 ? best : Math.min(240, Math.max(1, Math.round(fps * 1000) / 1000))
}

/** First video clip's media frame rate (timeline order), snapped. */
function firstVideoFps(p: Project): number | null {
  const clips = Object.values(p.clips).sort((a, b) => a.start - b.start)
  for (const c of clips) {
    if (c.type !== 'video') continue
    const m = p.media[c.mediaId]
    const f = m?.fps ? snapProjectFps(m.fps) : null
    if (f) return f
  }
  return null
}

/** Apply and clear the pending "match first clip". Returns true when it changed the project. */
export function applyMatchFirstClip(p: Project): boolean {
  const mode = p.settings.matchFirstClip
  if (!mode) return false
  const hasVisual = Object.values(p.clips).some((c) => (c.type === 'video' || c.type === 'image') && p.media[c.mediaId])
  if (!hasVisual) return false
  const fps = firstVideoFps(p)
  if (mode === 'fps') {
    // Photos have no frame rate: keep waiting for the first video.
    if (!fps) return false
    p.settings.fps = fps
    p.settings.matchFirstClip = null
    return true
  }
  const size = originalCanvasSize(p)
  if (size) setCanvasSize(p, size.width, size.height)
  if (fps) p.settings.fps = fps
  p.settings.matchFirstClip = null
  return true
}
