/**
 * Player tracking for the one-click follow-cam: build a background plate of
 * the (tripod) shot, find the player under the user's click, then run
 * core/tracking/playerTracker forward and backward through the clip.
 */
import type { ChildProcess } from 'node:child_process'
import { PlayerTracker, boxFromClick, medianBackground, type PlayerBox, type RgbFrame } from '../../core/tracking/playerTracker'
import type { TrackSample } from '../../core/model/types'
import type { TrackingRequest } from '../../shared/ipc'
import { analysisSize, decodeRaw } from './tracking'

/** Player tracking runs at most at this rate; a camera path needs no more. */
const MAX_FPS = 30
/** Frames sampled across the clip for the background plate. */
const BG_SAMPLES = 24
const BLOCK_SEC = 2

export interface PlayerTrackProgress {
  progress: number
  samples: TrackSample[]
  /** The player's box at the pick time (fractions), once found. */
  region?: { x: number; y: number; w: number; h: number }
}

export class PlayerTrackingJob {
  private procs = new Set<ChildProcess>()
  cancelled = false

  constructor(
    private src: string,
    private req: TrackingRequest
  ) {}

  cancel(): void {
    this.cancelled = true
    for (const p of this.procs) p.kill('SIGKILL')
  }

  private reg = (p: ChildProcess | null, prev?: { cur: ChildProcess | null }) => {
    if (prev?.cur) this.procs.delete(prev.cur)
    if (p) this.procs.add(p)
    if (prev) prev.cur = p
  }

  private async still(sec: number, size: { w: number; h: number }, fps: number): Promise<RgbFrame | null> {
    let out: RgbFrame | null = null
    const slot = { cur: null as ChildProcess | null }
    await decodeRaw(this.src, Math.max(0, sec), 1, size, fps, 'rgb24', (f) => (out ??= f), (p) => this.reg(p, slot), 1)
    return out
  }

  /** Median of frames spread over the analysed span (4 decodes at a time). */
  private async background(size: { w: number; h: number }, fps: number): Promise<RgbFrame | null> {
    const r = this.req
    const span = r.toSec - r.fromSec
    const n = span < 1 ? 5 : BG_SAMPLES
    const times = Array.from({ length: n }, (_, i) => r.fromSec + ((i + 0.5) * span) / n)
    const frames: RgbFrame[] = []
    for (let i = 0; i < times.length && !this.cancelled; i += 4) {
      const got = await Promise.all(times.slice(i, i + 4).map((t) => this.still(t, size, fps).catch(() => null)))
      for (const f of got) if (f) frames.push(f)
    }
    return frames.length >= 5 ? medianBackground(frames) : null
  }

  async run(onProgress: (p: PlayerTrackProgress) => void): Promise<{ samples: TrackSample[]; region: { x: number; y: number; w: number; h: number } }> {
    const r = this.req
    const fps = Math.min(MAX_FPS, Math.max(1, r.fps || 30))
    const size = analysisSize(r)
    const dt = 1 / fps
    const pickIndex = Math.max(0, Math.round((r.pickSec - r.fromSec) / dt))
    const pickSec = Math.min(r.toSec, r.fromSec + pickIndex * dt)
    const total = Math.max(1, Math.round(((r.forwardOnly ? r.toSec - pickSec : r.toSec - r.fromSec)) / dt))

    const bg = await this.background(size, fps)
    if (this.cancelled) throw new Error('Cancelled')
    const first = await this.still(pickSec, size, fps)
    if (this.cancelled) throw new Error('Cancelled')
    if (!first) throw new Error('Could not read the frame you clicked')

    // The player's box: the one the user drew, or found around the click.
    let box: PlayerBox
    if (r.region.w > 0.004 && r.region.h > 0.004) box = { x: r.region.x * size.w, y: r.region.y * size.h, w: r.region.w * size.w, h: r.region.h * size.h }
    else box = boxFromClick(first, bg, r.region.x * size.w, r.region.y * size.h).box
    box.w = Math.max(6, box.w)
    box.h = Math.max(10, box.h)
    const region = { x: box.x / size.w, y: box.y / size.h, w: box.w / size.w, h: box.h / size.h }

    const toSample = (sec: number, b: PlayerBox, confidence: number): TrackSample => ({
      t: Math.round(sec * 1e6),
      x: b.x / size.w,
      y: b.y / size.h,
      w: b.w / size.w,
      h: b.h / size.h,
      confidence: Math.round(confidence * 1000) / 1000
    })
    const forward: TrackSample[] = []
    const backward: TrackSample[] = []
    let lastReport = 0
    const report = (force = false) => {
      if (!force && Date.now() - lastReport < 250) return
      lastReport = Date.now()
      onProgress({ progress: Math.min(1, (forward.length + backward.length) / (total + 1)), samples: [...[...backward].reverse(), ...forward], region })
    }
    report(true)

    // Forward from the pick frame.
    let tracker: PlayerTracker | null = null
    const slot = { cur: null as ChildProcess | null }
    await decodeRaw(this.src, pickSec, Math.max(dt, r.toSec - pickSec), size, fps, 'rgb24', (f, i) => {
      if (this.cancelled) return
      const sec = pickSec + i * dt
      if (!tracker) {
        // Initialise on the decoded pick frame (same decoder path as the rest).
        tracker = new PlayerTracker(f, box, { background: bg, fps })
        forward.push(toSample(sec, box, 1))
      } else {
        const s = tracker.update(f)
        forward.push(toSample(sec, s, s.confidence))
      }
      report()
    }, (p) => this.reg(p, slot))
    if (this.cancelled) throw new Error('Cancelled')

    // Backward: blocks before the pick, newest first, frames fed in reverse.
    if (!r.forwardOnly) {
      let back: PlayerTracker | null = null
      let blockEnd = pickSec
      let pickFrame: RgbFrame | null = null
      while (blockEnd > r.fromSec + dt / 2 && !this.cancelled) {
        const blockStart = Math.max(r.fromSec, blockEnd - BLOCK_SEC)
        const frames: RgbFrame[] = []
        await decodeRaw(this.src, blockStart, blockEnd - blockStart + dt / 2, size, fps, 'rgb24', (f) => frames.push(f), (p) => this.reg(p, slot))
        if (this.cancelled) break
        for (let k = frames.length - 1; k >= 0; k--) {
          const sec = blockStart + k * dt
          if (sec >= blockEnd - dt / 2) {
            if (!back && !pickFrame) pickFrame = frames[k]
            continue
          }
          if (!back) back = new PlayerTracker(pickFrame ?? frames[frames.length - 1], box, { background: bg, fps })
          const s = back.update(frames[k])
          backward.push(toSample(sec, s, s.confidence))
        }
        blockEnd = blockStart
        report()
      }
      if (this.cancelled) throw new Error('Cancelled')
    }
    const samples = [...backward.reverse(), ...forward]
    onProgress({ progress: 1, samples, region })
    return { samples, region }
  }
}
