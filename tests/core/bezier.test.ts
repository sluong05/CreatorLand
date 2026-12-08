import { describe, expect, it } from 'vitest'
import {
  CURVE_PRESETS,
  addClip,
  addKeyframes,
  bezierPiece,
  createClipForMedia,
  easingAsBezier,
  evalBezier,
  evaluateProperty,
  setKeyframeCurve,
  setKeyframeEasing,
  sliceKeyframes,
  splitClip,
  validateProject,
  type ImageClip,
  type Keyframe
} from '@core/index'
import { applyEasing } from '@core/model/keyframes'
import { S, baseProject, videoTrack } from './fixtures'

const kf = (time: number, value: number, extra: Partial<Keyframe> = {}): Keyframe => ({ id: `k${time}`, time, value, easing: 'linear', ...extra })

describe('cubic-bezier easing', () => {
  it('matches the line for linear handles and hits the ends exactly', () => {
    for (const x of [0, 0.1, 0.33, 0.5, 0.9, 1]) expect(evalBezier([0, 0, 1, 1], x)).toBeCloseTo(x, 6)
    for (const p of CURVE_PRESETS) {
      expect(evalBezier(p.handles, 0)).toBe(0)
      expect(evalBezier(p.handles, 1)).toBe(1)
    }
  })

  it('is close to the named easings it replaces', () => {
    for (const e of ['ease-in', 'ease-out', 'ease-in-out'] as const) {
      const b = easingAsBezier(e)
      for (let x = 0; x <= 1; x += 0.05) expect(Math.abs(evalBezier(b, x) - applyEasing(e, x))).toBeLessThan(0.04)
    }
  })

  it('overshoots for the overshoot preset and dips for anticipate', () => {
    const over = CURVE_PRESETS.find((p) => p.id === 'overshoot')!.handles
    const ant = CURVE_PRESETS.find((p) => p.id === 'anticipate')!.handles
    let maxY = 0
    let minY = 1
    for (let x = 0; x <= 1; x += 0.01) {
      maxY = Math.max(maxY, evalBezier(over, x))
      minY = Math.min(minY, evalBezier(ant, x))
    }
    expect(maxY).toBeGreaterThan(1.05)
    expect(minY).toBeLessThan(-0.05)
  })

  it('a piece of a curve, renormalised, traces the same path', () => {
    const b = [0.34, 1.56, 0.64, 1] as const
    const [p0, p1] = [0.2, 0.7]
    const piece = bezierPiece(b, p0, p1)!
    const y0 = evalBezier(b, p0)
    const y1 = evalBezier(b, p1)
    for (let q = 0; q <= 1; q += 0.1) {
      const x = p0 + (p1 - p0) * q
      expect(y0 + (y1 - y0) * evalBezier(piece, q)).toBeCloseTo(evalBezier(b, x), 4)
    }
  })

  it('interpolates keyframes with the curve', () => {
    const keys = [kf(0, 0, { easing: 'bezier', bezier: [0.9, 0, 0.1, 1] }), kf(S(1), 100)]
    const clip = { keyframes: { 'visual.opacity': keys } } as never
    expect(evaluateProperty(clip, 'visual.opacity', S(0.5))).toBeCloseTo(50, 3)
    expect(evaluateProperty(clip, 'visual.opacity', S(0.2))!).toBeLessThan(5)
    // Missing handles fall back to linear instead of breaking.
    const bad = {
      keyframes: {
        'visual.opacity': [kf(0, 0, { easing: 'bezier' }), kf(S(1), 100)]
      }
    } as never
    expect(evaluateProperty(bad, 'visual.opacity', S(0.25))).toBeCloseTo(25, 6)
  })

  it('slicing a curved segment keeps the motion unchanged', () => {
    const keys = [kf(0, 10, { easing: 'bezier', bezier: [0.34, 1.56, 0.64, 1] }), kf(S(2), 90), kf(S(3), 0)]
    const sliced = sliceKeyframes({ x: keys }, S(0.5), S(1.5)).x
    const before = { keyframes: { x: keys } } as never
    const after = { keyframes: { x: sliced } } as never
    for (let t = 0; t <= S(1); t += S(0.05)) expect(evaluateProperty(after, 'x', t)!).toBeCloseTo(evaluateProperty(before, 'x', t + S(0.5))!, 3)
    expect(sliced[0].easing).toBe('bezier')
  })
})

describe('graph editor operations', () => {
  function animated() {
    const p = baseProject()
    const img = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 })) as ImageClip
    addKeyframes(p, img.id, ['visual.opacity'], 0, {
      values: { 'visual.opacity': 0 }
    })
    addKeyframes(p, img.id, ['visual.opacity'], S(2), {
      values: { 'visual.opacity': 1 }
    })
    return { p, img: p.clips[img.id] as ImageClip }
  }

  it('sets a clamped custom curve and switching to "Custom curve" starts from the current easing', () => {
    const { p, img } = animated()
    const k0 = img.keyframes['visual.opacity'][0]
    setKeyframeEasing(p, img.id, [{ path: 'visual.opacity', id: k0.id }], 'ease-out')
    setKeyframeEasing(p, img.id, [{ path: 'visual.opacity', id: k0.id }], 'bezier')
    expect(k0.bezier).toEqual(easingAsBezier('ease-out'))
    setKeyframeCurve(p, img.id, [{ path: 'visual.opacity', id: k0.id }], [1.5, 3, -0.2, 0.5])
    expect(k0.easing).toBe('bezier')
    expect(k0.bezier).toEqual([1, 1.6, 0, 0.5])
    expect(() => setKeyframeCurve(p, img.id, [{ path: 'visual.opacity', id: k0.id }], [NaN, 0, 1, 1])).toThrow()
    expect(validateProject(p)).toEqual([])
  })

  it('adding a key on a curve splits it without changing the motion', () => {
    const { p, img } = animated()
    const k0 = img.keyframes['visual.opacity'][0]
    setKeyframeCurve(p, img.id, [{ path: 'visual.opacity', id: k0.id }], [0.16, 1, 0.3, 1])
    const sample = () => Array.from({ length: 21 }, (_, i) => evaluateProperty(p.clips[img.id], 'visual.opacity', (S(2) * i) / 20)!)
    const before = sample()
    addKeyframes(p, img.id, ['visual.opacity'], S(0.6))
    expect(p.clips[img.id].keyframes['visual.opacity']).toHaveLength(3)
    sample().forEach((v, i) => expect(v).toBeCloseTo(before[i], 4))
  })

  it('splitting a clip in the middle of a curve keeps both halves on the same path', () => {
    const { p, img } = animated()
    const k0 = img.keyframes['visual.opacity'][0]
    setKeyframeCurve(p, img.id, [{ path: 'visual.opacity', id: k0.id }], [0.68, -0.6, 0.32, 1.6])
    const before = Array.from({ length: 21 }, (_, i) => evaluateProperty(p.clips[img.id], 'visual.opacity', (S(2) * i) / 20)!)
    const [a, b] = splitClip(p, img.id, S(0.8))!
    for (let i = 0; i <= 20; i++) {
      const t = (S(2) * i) / 20
      const c = t < S(0.8) ? p.clips[a] : p.clips[b]
      expect(evaluateProperty(c, 'visual.opacity', t - c.start)!).toBeCloseTo(before[i], 4)
    }
  })
})
