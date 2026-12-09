import { describe, expect, it } from 'vitest'
import {
  cameraPath,
  computeCorrection,
  decodeMotion,
  encodeMotion,
  encodeShear,
  estimateReadout,
  knotAt,
  MotionEstimator,
  readoutFrames,
  rowWarp,
  shutterModel,
  decodeShear,
  pathAt,
  stabilizeAt,
  TYPICAL_READOUT_MS,
  zoomNeeded,
  type FrameMotion,
  type GrayFrame,
  type StabilizeAnalysis
} from '@core/index'

function scene(x: number, y: number): number {
  return (
    128 +
    40 * Math.sin(x * 0.21 + Math.sin(y * 0.05) * 2) * Math.cos(y * 0.17) +
    30 * Math.sin(x * 0.07 - y * 0.13 + Math.cos(x * 0.031) * 4) +
    20 * Math.cos(Math.hypot(x - 40, y - 30) * 0.3)
  )
}

/** Shaky handheld pan: content position (px) at time t (frames). */
const camX = (t: number) => 4 * t + 3 * Math.sin(1.3 * t) + 1.5 * Math.sin(2.9 * t + 1)
const camY = (t: number) => 2 * Math.sin(1.1 * t + 0.5) + 1 * Math.sin(2.3 * t)

/** Frame i of a rolling-shutter camera: row y is captured at i + (y/h − ½)·R. */
function rsFrame(w: number, h: number, i: number, R: number): GrayFrame {
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const t = i + ((y + 0.5) / h - 0.5) * R
    const tx = camX(t)
    const ty = camY(t)
    for (let x = 0; x < w; x++) d[y * w + x] = Math.max(0, Math.min(255, Math.round(scene(x - tx, y - ty))))
  }
  return { width: w, height: h, data: d }
}

function analyse(R: number, frames = 70): { a: StabilizeAnalysis; motion: FrameMotion[] } {
  const est = new MotionEstimator()
  const motion: FrameMotion[] = []
  for (let i = 0; i < frames; i++) motion.push(est.next(rsFrame(320, 180, i, R)))
  return { a: { version: 1, start: 0, fps: 30, frames, width: 320, height: 180, motion: encodeMotion(motion), shear: encodeShear(motion) }, motion }
}

describe('rolling-shutter correction', () => {
  it('measures the shear of a wobbling frame pair', () => {
    const { motion } = analyse(0.6, 12)
    for (let i = 2; i < 11; i++) {
      const m = motion[i]
      expect(m.ok).toBe(true)
      // Bottom minus top row movement: R·(P'(i) − P'(i−1)), with the true path's derivative.
      const der = (f: (t: number) => number, t: number) => (f(t + 1e-3) - f(t - 1e-3)) / 2e-3
      const want = 0.6 * (der(camX, i) - der(camX, i - 1)) * ((180 - 1) / 180)
      expect(Math.abs((m.shx ?? 0) - want)).toBeLessThan(0.6)
    }
  })

  it('estimates the readout time from shaky footage, and ~0 for a global shutter', () => {
    const fast = analyse(0.6)
    const e = estimateReadout(fast.a, decodeMotion(fast.a.motion, fast.a.frames))!
    expect(e.measured).toBe(true)
    expect(Math.abs(e.frames - 0.6)).toBeLessThan(0.1)
    expect(e.ms).toBeCloseTo((e.frames / 30) * 1000, 6)
    const global = analyse(0)
    const g = estimateReadout(global.a, decodeMotion(global.a.motion, global.a.frames))!
    expect(g.measured).toBe(true)
    expect(g.frames).toBeLessThan(0.08)
  })

  it('falls back to a typical readout without shake, and to none for old analyses', () => {
    const motion: FrameMotion[] = Array.from({ length: 50 }, (_, i) => ({ dx: i ? 2 : 0, dy: 0, da: 0, ds: 0, ok: true, shx: 0, shy: 0 }))
    const a: StabilizeAnalysis = { version: 1, start: 0, fps: 30, frames: 50, width: 320, height: 180, motion: encodeMotion(motion), shear: encodeShear(motion) }
    const e = estimateReadout(a, decodeMotion(a.motion, a.frames))!
    expect(e.measured).toBe(false)
    expect(e.ms).toBe(TYPICAL_READOUT_MS)
    expect(readoutFrames({ level: 'recommended', analysis: a })).toBeCloseTo(0.3, 6)
    expect(readoutFrames({ level: 'recommended', analysis: a, rollingShutter: 'off' })).toBe(0)
    expect(readoutFrames({ level: 'recommended', analysis: a, rollingShutter: 20 })).toBeCloseTo(0.6, 6)
    expect(readoutFrames({ level: 'off', analysis: a, rollingShutter: 20 })).toBe(0)
    const old = { ...a, shear: undefined }
    expect(estimateReadout(old, decodeMotion(a.motion, a.frames))).toBeNull()
    expect(readoutFrames({ level: 'recommended', analysis: old })).toBe(0)
  })

  it('moves every row back to where the middle row saw the scene', () => {
    const R = 0.6
    const { a } = analyse(R)
    const path = cameraPath(a)
    const sm = shutterModel(path, R, decodeShear(a))
    // Measured path is relative to frame 0's middle row.
    const x0 = camX(0)
    let err = 0
    let skew = 0
    for (let i = 10; i < 60; i++) {
      const w = rowWarp(sm, i, 9)
      for (let k = 0; k < 9; k++) {
        const yn = k / 8
        const tx = camX(i) - camX(i + (yn - 0.5) * R)
        const ty = camY(i) - camY(i + (yn - 0.5) * R)
        skew += tx * tx + ty * ty
        err += (w.x[k] - tx) ** 2 + (w.y[k] - ty) ** 2
      }
      expect(Math.abs(path[0][i] - (camX(i) - x0))).toBeLessThan(1.5)
    }
    // The leftover after correction is a small part of the rolling-shutter displacement (it is up to ±5 px here).
    expect(Math.sqrt(err / skew)).toBeLessThan(0.15)
  })

  it('the layer transform carries the row warp, and the zoom hides the moved edges', () => {
    const { a } = analyse(0.6)
    const st = { level: 'recommended' as const, analysis: a }
    const t = stabilizeAt(st, Math.round((30 * 1e6) / 30))!
    expect(t.rows).toBeDefined()
    expect(t.rows!.x).toHaveLength(9)
    expect(knotAt(t.rows!.x, 0.5)).toBeCloseTo(0, 6)
    expect(stabilizeAt({ ...st, rollingShutter: 'off' }, 1e6)!.rows).toBeUndefined()
    const R = readoutFrames(st)
    const c = computeCorrection(a, 'recommended', undefined, R)
    const sm = shutterModel(cameraPath(a), R, decodeShear(a))
    for (let i = 0; i < a.frames; i++) {
      const w = rowWarp(sm, i, 2)
      const need = zoomNeeded(c.frames[i * 4], c.frames[i * 4 + 1], c.frames[i * 4 + 2], c.frames[i * 4 + 3], 320, 180, { top: [w.x[0], w.y[0], w.a[0]], bottom: [w.x[1], w.y[1], w.a[1]] })
      expect(need).toBeLessThanOrEqual(c.zoom + 1e-6)
    }
  })

  it('Hermite path sampling hits the samples and extends linearly', () => {
    const p = new Float64Array([0, 1, 4, 9, 16])
    const sm = shutterModel([p, new Float64Array(5), new Float64Array(5)], 0, null)
    expect(pathAt(sm, 0, 2)).toBe(4)
    expect(pathAt(sm, 0, -1)).toBe(-1)
    expect(pathAt(sm, 0, 5)).toBe(23)
    expect(pathAt(sm, 0, 2.5)).toBeCloseTo(6.25, 1)
  })
})
