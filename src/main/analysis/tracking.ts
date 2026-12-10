/**
 * Motion tracking jobs: decode the clip's frames with FFmpeg (grayscale,
 * ≤ 480 px wide, constant frame rate) and run core/tracking RegionTracker
 * forward and backward from the frame where the user drew the region.
 */
import type { ChildProcess } from 'node:child_process'
import { RegionTracker, type GrayFrame } from '../../core/tracking/tracker'
import type { TrackSample } from '../../core/model/types'
import { spawnFfmpeg } from '../services/ffmpeg'

export interface TrackRequest {
  /** Source times (s) to analyse; the pick time lies within. */
  fromSec: number
  toSec: number
  pickSec: number
  /** Region at the pick time, fractions of the displayed frame (centre + size). */
  region: { x: number; y: number; w: number; h: number }
  /** Displayed (rotation-applied) media size and frame rate. */
  width: number
  height: number
  fps: number
}

export interface TrackProgress {
  progress: number
  /** Samples found so far (sorted by time). */
  samples: TrackSample[]
}

const MAX_WIDTH = 480
const BLOCK_SEC = 4

export function analysisSize(r: TrackRequest): { w: number; h: number } {
  const w = Math.min(MAX_WIDTH, Math.round(r.width) & ~1) || MAX_WIDTH
  const h = Math.max(2, Math.round((w * r.height) / r.width / 2) * 2)
  return { w, h }
}

/** Decode [fromSec, fromSec + durSec) as gray frames; calls onFrame in order. Resolves when done. */
export function decodeGray(
  src: string,
  fromSec: number,
  durSec: number,
  size: { w: number; h: number },
  fps: number,
  onFrame: (f: GrayFrame, index: number) => void,
  registerProc: (p: ChildProcess | null) => void
): Promise<void> {
  return decodeRaw(src, fromSec, durSec, size, fps, 'gray', onFrame, registerProc)
}

/**
 * Decode [fromSec, fromSec + durSec) as raw frames (1 byte per pixel for
 * gray, 3 for rgb24) at a constant rate; calls onFrame in order. `maxFrames`
 * stops after that many frames (e.g. 1 for a single still).
 */
export function decodeRaw(
  src: string,
  fromSec: number,
  durSec: number,
  size: { w: number; h: number },
  fps: number,
  pixFmt: 'gray' | 'rgb24',
  onFrame: (f: { width: number; height: number; data: Uint8Array }, index: number) => void,
  registerProc: (p: ChildProcess | null) => void,
  maxFrames?: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawnFfmpeg([
      '-v', 'error', '-nostdin',
      '-ss', fromSec.toFixed(6),
      '-i', src,
      '-t', durSec.toFixed(6),
      '-an', '-sn', '-dn',
      '-vf', `fps=${fps},scale=${size.w}:${size.h}:flags=area,format=${pixFmt}`,
      ...(maxFrames ? ['-frames:v', String(maxFrames)] : []),
      '-f', 'rawvideo', '-pix_fmt', pixFmt,
      'pipe:1'
    ])
    registerProc(proc)
    const frameBytes = size.w * size.h * (pixFmt === 'rgb24' ? 3 : 1)
    let pending: Buffer = Buffer.alloc(0)
    let index = 0
    let err = ''
    proc.stdout?.on('data', (d: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, d]) : d
      while (pending.length >= frameBytes) {
        const data = new Uint8Array(pending.subarray(0, frameBytes))
        pending = pending.subarray(frameBytes)
        onFrame({ width: size.w, height: size.h, data }, index++)
      }
    })
    proc.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-1000)))
    proc.on('error', reject)
    proc.on('close', (code, signal) => {
      registerProc(null)
      if (signal) reject(new Error('Cancelled'))
      else if (code === 0) resolve()
      else reject(new Error(`Frame decode failed: ${err.trim().split('\n').pop() ?? code}`))
    })
  })
}

export class TrackingJob {
  private proc: ChildProcess | null = null
  cancelled = false

  constructor(
    private src: string,
    private req: TrackRequest
  ) {}

  cancel(): void {
    this.cancelled = true
    this.proc?.kill('SIGKILL')
  }

  async run(onProgress: (p: TrackProgress) => void): Promise<TrackSample[]> {
    const r = this.req
    const fps = Math.min(120, Math.max(1, r.fps || 30))
    const size = analysisSize(r)
    const dt = 1 / fps
    // Snap the pick to a frame of the fps grid starting at fromSec.
    const pickIndex = Math.max(0, Math.round((r.pickSec - r.fromSec) / dt))
    const pickSec = r.fromSec + pickIndex * dt
    const total = Math.max(1, Math.round((r.toSec - r.fromSec) / dt))
    const forward: TrackSample[] = []
    const backward: TrackSample[] = []
    const toSample = (sec: number, b: { x: number; y: number; w: number; h: number; angle?: number }, confidence: number): TrackSample => ({
      t: Math.round(sec * 1e6),
      x: b.x / size.w,
      y: b.y / size.h,
      w: b.w / size.w,
      h: b.h / size.h,
      confidence,
      rot: Math.round((b.angle ?? 0) * 100) / 100
    })
    const regionPx = { x: r.region.x * size.w, y: r.region.y * size.h, w: Math.max(8, r.region.w * size.w), h: Math.max(8, r.region.h * size.h) }
    const report = () =>
      onProgress({ progress: Math.min(1, (forward.length + backward.length) / (total + 1)), samples: [...[...backward].reverse(), ...forward] })
    const reg = (p: ChildProcess | null) => (this.proc = p)

    // Forward from the pick frame (the first decoded frame initialises the tracker).
    let tracker: RegionTracker | null = null
    let lastReport = Date.now()
    await decodeGray(this.src, pickSec, Math.max(dt, r.toSec - pickSec), size, fps, (f, i) => {
      if (this.cancelled) return
      const sec = pickSec + i * dt
      if (!tracker) {
        tracker = new RegionTracker(f, regionPx)
        forward.push(toSample(sec, regionPx, 1))
      } else {
        const s = tracker.update(f)
        forward.push(toSample(sec, s, s.confidence))
      }
      if (Date.now() - lastReport > 250) {
        lastReport = Date.now()
        report()
      }
    }, reg)
    if (this.cancelled) throw new Error('Cancelled')

    // Backward: decode blocks before the pick, newest block first, and feed frames in reverse.
    let back: RegionTracker | null = null
    let blockEnd = pickSec
    let first: GrayFrame | null = null
    while (blockEnd > r.fromSec + dt / 2 && !this.cancelled) {
      const blockStart = Math.max(r.fromSec, blockEnd - BLOCK_SEC)
      const frames: GrayFrame[] = []
      // Include the frame AT blockEnd so the first backward block can initialise from the pick frame.
      await decodeGray(this.src, blockStart, blockEnd - blockStart + dt / 2, size, fps, (f) => frames.push(f), reg)
      if (this.cancelled) break
      const n = frames.length
      for (let k = n - 1; k >= 0; k--) {
        const sec = blockStart + k * dt
        if (sec >= blockEnd - dt / 2) {
          if (!back && !first) first = frames[k]
          continue
        }
        if (!back) back = new RegionTracker(first ?? frames[n - 1], regionPx)
        const s = back.update(frames[k])
        backward.push(toSample(sec, s, s.confidence))
      }
      blockEnd = blockStart
      report()
    }
    if (this.cancelled) throw new Error('Cancelled')
    const all = [...backward.reverse(), ...forward]
    onProgress({ progress: 1, samples: all })
    return all
  }
}

/** Downscaled JPEG of the frame at `sec` (data URL), for drawing the tracking region. */
export async function frameImage(src: string, sec: number, maxWidth = 960): Promise<string> {
  const out = await new Promise<Buffer>((resolve, reject) => {
    const proc = spawnFfmpeg([
      '-v', 'error', '-nostdin',
      '-ss', Math.max(0, sec).toFixed(6),
      '-i', src,
      '-frames:v', '1',
      '-an',
      '-vf', `scale='min(${maxWidth},iw)':-2`,
      '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '4',
      'pipe:1'
    ])
    const parts: Buffer[] = []
    let err = ''
    proc.stdout?.on('data', (d: Buffer) => parts.push(d))
    proc.stderr?.on('data', (d: Buffer) => (err += d.toString()))
    proc.on('error', reject)
    proc.on('close', (code) => (code === 0 && parts.length ? resolve(Buffer.concat(parts)) : reject(new Error(`Could not read frame: ${err.trim() || code}`))))
  })
  return `data:image/jpeg;base64,${out.toString('base64')}`
}

