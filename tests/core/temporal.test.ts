import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, createTextClip, resolveFrame, upsertKeyframe, type TextClip, type VideoClip } from '@core/index'
import { setClipSpeed } from '@core/timeline/operations'
import { setSpeedCurve } from '@core/speed/speedOps'
import { cornerTravel, frameMix, motionBlurSamples, quantizeWeights, relativeMatrix } from '@core/composition/temporal'
import type { LayerBox } from '@core/composition/resolve'
import { planDirect } from '@core/export/directPlan'
import { S, baseProject, videoTrack } from './fixtures'

const FD = 1e6 / 30
const box = (cx: number, cy = 540, w = 1920, h = 1080, rotation = 0): LayerBox => ({ cx, cy, width: w, height: h, rotation, flipH: false, flipV: false })
const apply = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

describe('temporal weights', () => {
  it('quantizes to integers summing to 255', () => {
    for (const ws of [[1, 1, 1], [0.3, 0.7], Array(12).fill(1), Array(32).fill(1), [1, 0, 2]]) {
      const q = quantizeWeights(ws)
      expect(q.reduce((a, b) => a + b, 0)).toBe(255)
      q.forEach((v) => expect(Number.isInteger(v)).toBe(true))
    }
    expect(quantizeWeights([0.25, 0.75])).toEqual([64, 191])
  })
})

describe('frame mix', () => {
  const base = { sourceAhead: null, shutter: 0, frameDur: FD, mediaMax: S(10) - 1 }
  it('blends the two neighbouring frames by position in slow-mo', () => {
    // Decoders show the frame at st + 1 ms, so positions are measured from there.
    const st = Math.round(10 * FD + 0.25 * FD) - 1000
    const m = frameMix({ ...base, sourceTime: st, rate: 0.25, slowMo: true })!
    expect(m.map((e) => e.time)).toEqual([st, Math.round(st + FD)])
    expect(m.map((e) => e.weight)).toEqual([191, 64])
    // Exactly on a frame: no blend.
    expect(frameMix({ ...base, sourceTime: Math.ceil(10 * FD) - 1000, rate: 0.25, slowMo: true })).toBeNull()
    // Normal speed or option off: no blend.
    expect(frameMix({ ...base, sourceTime: st, rate: 1, slowMo: true })).toBeNull()
    expect(frameMix({ ...base, sourceTime: st, rate: 0.25, slowMo: false })).toBeNull()
  })

  it('averages the skipped frames when footage plays fast with motion blur', () => {
    const shutter = Math.round(0.5 * FD)
    const st = Math.round(30 * FD)
    // 1x: footage keeps its own blur.
    expect(frameMix({ ...base, sourceTime: st, sourceAhead: st + shutter, shutter, rate: 1, slowMo: false })).toBeNull()
    // 4x: the shutter covers 2 source frames, of which 1.5 are extra.
    const m = frameMix({ ...base, sourceTime: st, sourceAhead: st + 4 * shutter, shutter, rate: 4, slowMo: false })!
    expect(m.length).toBe(2)
    expect(m[0].time).toBe(st)
    expect(m.reduce((a, e) => a + e.weight, 0)).toBe(255)
    // 10x caps the number of frames.
    const big = frameMix({ ...base, sourceTime: st, sourceAhead: st + 40 * shutter, shutter, rate: 40, slowMo: false })!
    expect(big.length).toBeLessThanOrEqual(8)
    expect(big.reduce((a, e) => a + e.weight, 0)).toBe(255)
  })
})

describe('motion blur samples', () => {
  it('relative matrices map the layer at t onto the layer at each sample', () => {
    const a = box(960)
    const b = box(1060, 540, 1920 * 1.2, 1080 * 1.2, 10)
    const m = relativeMatrix(a, b)!
    // Center of a goes to center of b; a corner goes to the matching corner of b.
    expect(apply(m, 960, 540)).toEqual([expect.closeTo(1060, 6), expect.closeTo(540, 6)])
    const r = (10 * Math.PI) / 180
    const cx = 1060 + Math.cos(r) * 1152 - Math.sin(r) * 648
    const cy = 540 + Math.sin(r) * 1152 + Math.cos(r) * 648
    const got = apply(m, 1920, 1080)
    expect(got[0]).toBeCloseTo(cx, 6)
    expect(got[1]).toBeCloseTo(cy, 6)
  })

  it('uses more samples for longer movement and none when still', () => {
    expect(motionBlurSamples(box(960), () => box(960))).toBeNull()
    const short = motionBlurSamples(box(960), (f) => box(960 + 10 * f))!
    const long = motionBlurSamples(box(960), (f) => box(960 + 200 * f))!
    expect(short.matrices.length).toBe(5)
    expect(long.matrices.length).toBe(32)
    expect(long.weights.reduce((a, b) => a + b, 0)).toBe(255)
    expect(cornerTravel([box(0), box(30), box(30, 580)])).toBeCloseTo(70)
  })
})

describe('resolve integration', () => {
  it('attaches a frame mix to slowed clips with smooth slow-mo', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    setClipSpeed(p, v.id, 0.25)
    const at = S(1) + 10_000
    expect(resolveFrame(p, at).layers[0].frameMix).toBeUndefined()
    ;(p.clips[v.id] as VideoClip).slowMo = 'blend'
    const L = resolveFrame(p, at).layers[0]
    expect(L.frameMix?.length).toBe(2)
    expect(L.frameMix![0].time).toBe(L.sourceTime)
    // Not on a freeze frame.
    ;(p.clips[v.id] as VideoClip).freezeFrame = true
    expect(resolveFrame(p, at).layers[0].frameMix).toBeUndefined()
  })

  it('blurs fast parts of a speed ramp and leaves 1x parts alone', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    setSpeedCurve(p, v.id, [{ u: 0, speed: 1 }, { u: 0.4, speed: 1 }, { u: 0.6, speed: 6 }, { u: 1, speed: 6 }])
    ;(p.clips[v.id] as VideoClip).visual.motionBlur = { enabled: true, shutter: 0.5 }
    const c = p.clips[v.id] as VideoClip
    expect(resolveFrame(p, Math.round(c.duration * 0.1)).layers[0].frameMix).toBeUndefined()
    expect(resolveFrame(p, Math.round(c.duration * 0.9)).layers[0].frameMix?.length).toBeGreaterThan(1)
    // A still layer gets no transform blur.
    expect(resolveFrame(p, Math.round(c.duration * 0.9)).layers[0].motionBlur).toBeUndefined()
  })

  it('follows position keyframes over the shutter and keeps them out of the direct export', () => {
    const p = baseProject()
    p.settings.fps = 30
    const t = addClip(p, createTextClip({ trackId: videoTrack(p), start: 0 }, { content: 'Ace!' })) as TextClip
    upsertKeyframe(t.keyframes, 'visual.transform.x', 0, 0.1)
    upsertKeyframe(t.keyframes, 'visual.transform.x', S(1), 0.9)
    expect(resolveFrame(p, S(0.5)).layers[0].motionBlur).toBeUndefined()
    t.visual.motionBlur = { enabled: true, shutter: 0.5 }
    const L = resolveFrame(p, S(0.5)).layers[0]
    const mb = L.motionBlur!
    expect(mb).toBeDefined()
    // Samples spread evenly around the layer's position at t: ±(0.8 × 1920 px/s × 1/120 s).
    const xs = mb.matrices.map((m) => m[4] + m[0] * L.box.cx + m[2] * L.box.cy - L.box.cx)
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs), 0)
    expect(Math.max(...xs)).toBeLessThanOrEqual((0.8 * 1920) / 120 + 1)
    expect(Math.max(...xs)).toBeGreaterThan(10)
    // After the last keyframe nothing moves.
    expect(resolveFrame(p, S(2)).layers[0].motionBlur).toBeUndefined()
    // The fast export path renders these frames instead of overlaying a still title.
    const plan = planDirect(3, (i) => resolveFrame(p, S(0.4 + i * 0.1)), (i) => S(0.4 + i * 0.1))
    expect(plan.ok ? plan.plan.segments.map((s) => s.kind) : plan.reason).toEqual(plan.ok ? ['render'] : 'motion blur on a title or image')
  })
})
