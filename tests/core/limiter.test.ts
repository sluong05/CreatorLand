import { describe, expect, it } from 'vitest'
import { MAX_CLIP_DB, MAX_CLIP_GAIN, SOFT_CLIP_CEILING, SOFT_CLIP_RANGE, SOFT_CLIP_THRESHOLD, softClip, softClipCurve } from '@core/audio/limiter'
import { describeProperty } from '@core/animation/properties'
import { clipGainAt } from '@core/composition/resolve'

describe('50x clip volume', () => {
  it('allows volume up to 50x (+34 dB)', () => {
    expect(MAX_CLIP_GAIN).toBe(50)
    expect(MAX_CLIP_DB).toBeCloseTo(33.98, 2)
    expect(describeProperty('audio.volume').max).toBe(50)
  })

  it('applies the full 50x in the clip gain envelope', () => {
    const clip = { audio: { volume: 50 }, keyframes: {} }
    const seg = { start: 0, duration: 1_000_000, normalizeGain: 1, fadeIn: 0, fadeOut: 0, duck: null, clip } as never
    expect(clipGainAt(seg, 500_000)).toBe(50)
  })
})

describe('soft clipper', () => {
  it('is transparent below the threshold', () => {
    for (const x of [0, 0.001, -0.25, 0.5, -0.8, SOFT_CLIP_THRESHOLD]) expect(softClip(x)).toBe(x)
  })

  it('never exceeds the ceiling, stays monotonic and odd', () => {
    let prev = -Infinity
    for (let x = 0; x <= 40; x += 0.01) {
      const y = softClip(x)
      expect(y).toBeLessThanOrEqual(SOFT_CLIP_CEILING)
      expect(y).toBeGreaterThanOrEqual(prev)
      expect(softClip(-x)).toBe(-y)
      prev = y
    }
    expect(softClip(SOFT_CLIP_RANGE)).toBeGreaterThan(0.98)
  })

  it('has a continuous slope at the knee', () => {
    const e = 1e-6
    const slope = (softClip(SOFT_CLIP_THRESHOLD + e) - softClip(SOFT_CLIP_THRESHOLD)) / e
    expect(slope).toBeCloseTo(1, 3)
  })

  it('curve is linear (input × RANGE) inside the threshold so interpolation is exact', () => {
    const n = 65537
    const c = softClipCurve(n)
    expect(c[(n - 1) / 2]).toBe(0)
    // u = 0.05 → input 0.4
    const i = Math.round(((0.05 + 1) * (n - 1)) / 2)
    const u = -1 + (2 * i) / (n - 1)
    expect(c[i]).toBeCloseTo(u * SOFT_CLIP_RANGE, 6)
    expect(c[0]).toBeCloseTo(-softClip(SOFT_CLIP_RANGE), 6)
    expect(c[n - 1]).toBeCloseTo(softClip(SOFT_CLIP_RANGE), 6)
  })
})
