/**
 * Stabilization analysis: decode a source span as small grayscale frames
 * with FFmpeg and measure the camera motion between consecutive frames
 * (core/stabilize/motion.ts). Results are cached on disk per file version
 * and span, so splitting, undoing or re-applying is instant.
 *
 * Runs in a worker thread in the app (stabilizeWorker.ts) so the main
 * process keeps serving media while it works.
 */
import type { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MotionEstimator, type FrameMotion } from '../../core/stabilize/motion'
import { encodeMotion } from '../../core/stabilize/stabilize'
import { encodeShear } from '../../core/stabilize/rollingShutter'
import type { StabilizeAnalysis } from '../../core/model/types'
import type { StabilizeRequest } from '../../shared/ipc'
import { cacheSubdir } from '../services/appPaths'
import { fileKey, produceAtomically } from '../media/cache'
import { decodeGray } from './tracking'

/** Analysis frames are at most this wide (motion is measured with sub-pixel precision). */
export const ANALYSIS_WIDTH = 320
/** Faster footage is analysed at this rate (corrections are interpolated in between). */
export const MAX_ANALYSIS_FPS = 60
/** 2: adds rolling-shutter shear. */
const CACHE_VERSION = 2

export function analysisSize(req: Pick<StabilizeRequest, 'width' | 'height'>): { w: number; h: number } {
  const w = Math.min(ANALYSIS_WIDTH, Math.round(req.width) & ~1) || ANALYSIS_WIDTH
  const h = Math.max(32, Math.round((w * req.height) / req.width / 2) * 2)
  return { w, h }
}

export function analysisFps(fps: number): number {
  const f = fps > 0 ? fps : 30
  return f > MAX_ANALYSIS_FPS ? f / Math.ceil(f / MAX_ANALYSIS_FPS) : f
}

async function cachePath(src: string, req: StabilizeRequest): Promise<string> {
  const k = createHash('sha1')
    .update(`${await fileKey(src)}\0${Math.round(req.fromSec * 1000)}\0${Math.round(req.toSec * 1000)}\0${analysisFps(req.fps).toFixed(4)}\0${req.width}x${req.height}\0v${CACHE_VERSION}`)
    .digest('hex')
  return join(cacheSubdir('stabilize'), `${k}.json`)
}

export async function readCached(src: string, req: StabilizeRequest): Promise<StabilizeAnalysis | null> {
  try {
    const a = JSON.parse(await readFile(await cachePath(src, req), 'utf8')) as StabilizeAnalysis
    return a && a.version === 1 && typeof a.motion === 'string' ? a : null
  } catch {
    return null
  }
}

export interface StabilizeControl {
  cancelled: boolean
  proc: ChildProcess | null
}

/** Analyse (or load from cache) the camera motion of [fromSec, toSec]. */
export async function analyzeStabilization(
  src: string,
  req: StabilizeRequest,
  onProgress: (p: number) => void,
  ctl: StabilizeControl = { cancelled: false, proc: null }
): Promise<{ analysis: StabilizeAnalysis; cached: boolean }> {
  const hit = await readCached(src, req)
  if (hit) return { analysis: hit, cached: true }
  const fps = analysisFps(req.fps)
  const size = analysisSize(req)
  const dur = Math.max(1 / fps, req.toSec - req.fromSec)
  const expected = Math.max(1, Math.round(dur * fps))
  const est = new MotionEstimator()
  const motion: FrameMotion[] = []
  let last = 0
  await decodeGray(
    src,
    req.fromSec,
    dur + 0.5 / fps,
    size,
    fps,
    (f) => {
      if (ctl.cancelled) return
      motion.push(est.next(f))
      const now = Date.now()
      if (now - last > 200) {
        last = now
        onProgress(Math.min(0.99, motion.length / expected))
      }
    },
    (p) => (ctl.proc = p)
  )
  if (ctl.cancelled) throw new Error('Cancelled')
  if (motion.length < 2) throw new Error('The clip is too short to stabilize')
  const analysis: StabilizeAnalysis = {
    version: 1,
    start: Math.round(req.fromSec * 1e6),
    fps,
    frames: motion.length,
    width: size.w,
    height: size.h,
    motion: encodeMotion(motion),
    shear: encodeShear(motion)
  }
  const path = await cachePath(src, req)
  await produceAtomically(path, (tmp) => writeFile(tmp, JSON.stringify(analysis))).catch(() => undefined)
  onProgress(1)
  return { analysis, cached: false }
}
