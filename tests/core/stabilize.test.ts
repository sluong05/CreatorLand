import { describe, expect, it } from 'vitest'
import {
  addClip,
  analysisSpan,
  computeCorrection,
  createClipForMedia,
  decodeMotion,
  encodeMotion,
  gaussianSmooth,
  MotionEstimator,
  resolveFrame,
  stabilizeAt,
  snapToFrameGrid,
  stabilizeNeedsAnalysis,
  setStabilizeLevel,
  setStabilizeAnalysis,
  splitClip,
  STABILIZE_LEVELS,
  zoomNeeded,
  type FrameMotion,
  type GrayFrame,
  type StabilizeAnalysis,
  type VideoClip
} from '@core/index'
import { plainBaseProblem } from '@core/export/directPlan'
import { S, baseProject, videoTrack } from './fixtures'

/** A smooth but well-textured "scene", defined everywhere so it can be sampled at sub-pixel offsets. */
function scene(x: number, y: number): number {
  return (
    128 +
    40 * Math.sin(x * 0.21 + Math.sin(y * 0.05) * 2) * Math.cos(y * 0.17) +
    30 * Math.sin(x * 0.07 - y * 0.13 + Math.cos(x * 0.031) * 4) +
    20 * Math.cos(Math.hypot(x - 40, y - 30) * 0.3)
  )
}

/**
 * Camera view: content shifted by (tx, ty) px, rotated by a (rad) about the centre,
 * plus a bright moving "player" blob that should be ignored.
 */
function view(w: number, h: number, tx: number, ty: number, a = 0, blob?: { x: number; y: number }): GrayFrame {
  const d = new Uint8Array(w * h)
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // Inverse map: output px → scene coordinates.
      const ox = x - w / 2 - tx
      const oy = y - h / 2 - ty
      const sx = cos * ox + sin * oy + w / 2
      const sy = -sin * ox + cos * oy + h / 2
      let v = scene(sx, sy)
      if (blob && (x - blob.x) ** 2 + (y - blob.y) ** 2 < 14 * 14) v = 250 - ((x * 7 + y * 3) % 40)
      d[y * w + x] = Math.max(0, Math.min(255, Math.round(v)))
    }
  return { width: w, height: h, data: d }
}

describe('camera motion estimation', () => {
  it('recovers a sub-pixel shift and ignores a moving player', () => {
    const est = new MotionEstimator()
    est.next(view(320, 180, 0, 0, 0, { x: 100, y: 90 }))
    const m = est.next(view(320, 180, 3.5, -2.25, 0, { x: 130, y: 80 }))
    expect(m.ok).toBe(true)
    expect(m.dx).toBeCloseTo(3.5, 0)
    expect(Math.abs(m.dx - 3.5)).toBeLessThan(0.3)
    expect(Math.abs(m.dy + 2.25)).toBeLessThan(0.3)
    expect(Math.abs(m.da)).toBeLessThan(0.003)
    expect(Math.abs(m.ds)).toBeLessThan(0.003)
  })

  it('recovers a large shake (beyond the coarse search alone via prediction) and a small rotation', () => {
    const est = new MotionEstimator()
    est.next(view(320, 180, 0, 0))
    const m1 = est.next(view(320, 180, 18, 9))
    expect(Math.abs(m1.dx - 18)).toBeLessThan(0.4)
    expect(Math.abs(m1.dy - 9)).toBeLessThan(0.4)
    const m2 = est.next(view(320, 180, 18, 9, 0.01))
    expect(m2.ok).toBe(true)
    expect(Math.abs(m2.da - 0.01)).toBeLessThan(0.002)
  })

  it('reports no motion (not ok) on a flat frame', () => {
    const est = new MotionEstimator()
    const flat = { width: 320, height: 180, data: new Uint8Array(320 * 180).fill(90) }
    est.next(flat)
    const m = est.next(flat)
    expect(m.ok).toBe(false)
    expect(m.dx).toBe(0)
  })
})

/** Analysis of a slow pan (1 px/frame) with handheld jitter. */
function shakyAnalysis(frames = 300, fps = 30): { a: StabilizeAnalysis; jitter: number[] } {
  const motion: FrameMotion[] = []
  const pos: number[] = []
  const jitter: number[] = []
  for (let i = 0; i < frames; i++) {
    const j = 4 * Math.sin(i * 1.7) + 3 * Math.sin(i * 0.9 + 1)
    jitter.push(j)
    pos.push(i * 1 + j)
  }
  for (let i = 0; i < frames; i++) motion.push({ dx: i ? pos[i] - pos[i - 1] : 0, dy: i ? 0.5 * (jitter[i] - jitter[i - 1]) : 0, da: 0, ds: 0, ok: true })
  return { a: { version: 1, start: S(2), fps, frames, width: 320, height: 180, motion: encodeMotion(motion) }, jitter }
}

describe('stabilization correction', () => {
  it('encodes motion losslessly as Float32', () => {
    const m: FrameMotion[] = [
      { dx: 0, dy: 0, da: 0, ds: 0, ok: true },
      { dx: 1.25, dy: -3.5, da: 0.001, ds: -0.0005, ok: true },
      { dx: -100.125, dy: 7, da: -0.02, ds: 0.01, ok: true }
    ]
    const d = decodeMotion(encodeMotion(m), 3)
    expect(Array.from(d.slice(4, 8))).toEqual([1.25, -3.5, Math.fround(0.001), Math.fround(-0.0005)])
    expect(d[8]).toBe(-100.125)
  })

  it('keeps the pan, removes the jitter, and zooms within the level cap', () => {
    const { a, jitter } = shakyAnalysis()
    const motion = decodeMotion(a.motion, a.frames)
    for (const level of ['minimal', 'recommended', 'max'] as const) {
      const c = computeCorrection(a, level, motion)
      expect(c.zoom).toBeGreaterThan(1)
      expect(c.zoom).toBeLessThanOrEqual(STABILIZE_LEVELS[level].maxZoom + 1e-9)
      // Stabilized x path = raw path + correction. Its frame-to-frame jerk must be far below the raw jitter's.
      let x = 0
      let rawJerk = 0
      let stabJerk = 0
      const out: number[] = []
      for (let i = 0; i < a.frames; i++) {
        if (i) x += motion[i * 4]
        out.push(x + c.frames[i * 4])
      }
      for (let i = 30; i < a.frames - 31; i++) {
        rawJerk += Math.abs(jitter[i + 1] - 2 * jitter[i] + jitter[i - 1])
        stabJerk += Math.abs(out[i + 1] - 2 * out[i] + out[i - 1])
      }
      expect(stabJerk).toBeLessThan(rawJerk * 0.25)
      // The pan survives: the stabilized path still moves ~1 px per frame overall.
      expect((out[250] - out[50]) / 200).toBeGreaterThan(0.8)
      // No frame shows its edges at the chosen zoom.
      for (let i = 0; i < a.frames; i++) expect(zoomNeeded(c.frames[i * 4], c.frames[i * 4 + 1], c.frames[i * 4 + 2], c.frames[i * 4 + 3], 320, 180)).toBeLessThanOrEqual(c.zoom + 1e-6)
    }
  })

  it('smoothing keeps constant and linear signals', () => {
    const v = new Float64Array(50).map((_, i) => 3)
    expect(Array.from(gaussianSmooth(v, 5)).every((x) => Math.abs(x - 3) < 1e-9)).toBe(true)
    const lin = new Float64Array(50).map((_, i) => i * 2)
    expect(gaussianSmooth(lin, 3)[25]).toBeCloseTo(50, 6)
  })

  it('stabilizeAt interpolates and is null when off', () => {
    const { a } = shakyAnalysis()
    expect(stabilizeAt({ level: 'off', analysis: a }, S(3))).toBeNull()
    expect(stabilizeAt({ level: 'recommended', analysis: null }, S(3))).toBeNull()
    const span = analysisSpan(a)
    expect(span.start).toBe(S(2))
    expect(span.end).toBe(S(2) + Math.round((299 * 1e6) / 30))
    const t = stabilizeAt({ level: 'recommended', analysis: a }, S(3))!
    const c = computeCorrection(a, 'recommended')
    expect(t.x).toBeCloseTo(c.frames[30 * 4] / 320, 6)
    expect(t.scale).toBeCloseTo(c.zoom, 6)
    // Halfway between frames 30 and 31 the decoder still shows frame 30: use its correction exactly.
    const mid = stabilizeAt({ level: 'recommended', analysis: a }, S(3) + Math.round(1e6 / 60))!
    expect(mid.x).toBeCloseTo(c.frames[30 * 4] / 320, 6)
    // Just before frame 31's timestamp (within the decoders' 1 ms epsilon) it is frame 31.
    expect(stabilizeAt({ level: 'recommended', analysis: a }, S(3) + Math.round(1e6 / 30) - 500)!.x).toBeCloseTo(c.frames[31 * 4] / 320, 6)
    // A 120 fps source analysed at 30: interpolated between analysed frames.
    const hi = stabilizeAt({ level: 'recommended', analysis: a }, S(3) + Math.round(1e6 / 60), 120)!
    expect(hi.x).toBeCloseTo((c.frames[30 * 4] + c.frames[31 * 4]) / 2 / 320, 4)
    expect(snapToFrameGrid(1.234, 30)).toBeCloseTo(37 / 30, 9)
  })

  it('resolve gives stabilized video layers a content transform; the fast export path renders them', () => {
    const p = baseProject()
    const clip = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    const { a } = shakyAnalysis(300)
    clip.stabilization = { level: 'recommended', analysis: { ...a, start: 0 } }
    const f = resolveFrame(p, S(1))
    const L = f.layers[0]
    expect(L.stabilize).toBeDefined()
    expect(L.stabilize!.scale).toBeGreaterThan(1)
    expect(plainBaseProblem(L, f)).toBe('stabilized video')
    clip.stabilization = { level: 'off', analysis: a }
    const off = resolveFrame(p, S(1)).layers[0]
    expect(off.stabilize).toBeUndefined()
  })
})

describe('stabilization edits', () => {
  it('levels, analysis, split and re-analysis detection', () => {
    const p = baseProject()
    const clip = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    clip.duration = S(4)
    expect(stabilizeNeedsAnalysis(clip, p.media.med_v)).toBe(true)
    setStabilizeLevel(p, clip.id, 'max')
    expect(clip.stabilization).toEqual({ level: 'max', analysis: null })
    const { a } = shakyAnalysis(150, 30) // 0..~5 s at 30 fps
    setStabilizeAnalysis(p, clip.id, { ...a, start: 0 })
    expect(clip.stabilization!.level).toBe('max')
    expect(stabilizeNeedsAnalysis(clip, p.media.med_v)).toBe(false)
    // Trimmed out past the analysed span → needs a new analysis.
    clip.duration = S(8)
    expect(stabilizeNeedsAnalysis(clip, p.media.med_v)).toBe(true)
    clip.duration = S(4)
    const ids = splitClip(p, clip.id, S(2))!
    const r = p.clips[ids[1]] as VideoClip
    expect(r.stabilization?.analysis?.motion).toBe(a.motion)
    expect(stabilizeNeedsAnalysis(r, p.media.med_v)).toBe(false)
    setStabilizeLevel(p, clip.id, 'off')
    expect(resolveFrame(p, S(1)).layers[0].stabilize).toBeUndefined()
  })
})
