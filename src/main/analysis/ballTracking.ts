/**
 * Tennis ball tracking for the "Follow ball" camera: decode the clip at up to
 * 960 px wide and up to 60 fps (a ball is only a few pixels and moves a lot
 * per frame), run the three-frame ball detector on every frame, then link the
 * detections into the ball's flight path (core/tracking/ballTracker).
 *
 * Runs in a worker thread in the built app (ballWorker.ts); CPU-heavy.
 */
import type { ChildProcess } from 'node:child_process'
import { BallDetector, trackBall } from '../../core/tracking/ballTracker'
import type { TrackSample } from '../../core/model/types'
import type { TrackingRequest } from '../../shared/ipc'
import { decodeRaw } from './tracking'

const MAX_WIDTH = 960
const MAX_FPS = 60

export interface BallControl {
  cancelled: boolean
  proc: ChildProcess | null
}

/** Analysis frame size and rate for a request. */
export function ballAnalysisFormat(r: Pick<TrackingRequest, 'width' | 'height' | 'fps'>): { w: number; h: number; fps: number } {
  const w = Math.min(MAX_WIDTH, Math.round(r.width) & ~1) || MAX_WIDTH
  const h = Math.max(2, Math.round((w * r.height) / r.width / 2) * 2)
  // Keep the source's own frame rate when it is ≤ 60 (frames aren't duplicated or blended).
  const fps = Math.min(MAX_FPS, Math.max(10, r.fps || 30))
  return { w, h, fps }
}

export async function analyzeBall(src: string, r: TrackingRequest, onProgress: (progress: number) => void, ctl: BallControl): Promise<TrackSample[]> {
  const { w, h, fps } = ballAnalysisFormat(r)
  const det = new BallDetector()
  const total = Math.max(1, Math.round((r.toSec - r.fromSec) * fps))
  let last = 0
  await decodeRaw(src, r.fromSec, r.toSec - r.fromSec, { w, h }, fps, 'rgb24', (f, i) => {
    if (ctl.cancelled) return
    det.push(f)
    if (Date.now() - last > 250) {
      last = Date.now()
      onProgress(Math.min(0.97, (i + 1) / total))
    }
  }, (p) => (ctl.proc = p))
  if (ctl.cancelled) throw new Error('Cancelled')
  const cands = det.flush()
  const pts = trackBall(cands, { fps, width: w, height: h })
  onProgress(1)
  return pts.map((p) => ({
    t: Math.round((r.fromSec + p.i / fps) * 1e6),
    x: Math.round((p.x / w) * 1e5) / 1e5,
    y: Math.round((p.y / h) * 1e5) / 1e5,
    w: Math.round((10 / w) * 1e4) / 1e4,
    h: Math.round((10 / h) * 1e4) / 1e4,
    confidence: Math.round(p.confidence * 1000) / 1000
  }))
}
