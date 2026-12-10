import { describe, expect, it } from 'vitest'
import {
  applyModel,
  labStats,
  minimize,
  rgbToLab,
  samplePixels,
  scaleSolved,
  solveAutoAdjust,
  solveColorMatch,
  toneStats
} from '../../src/core/effects/colorAnalysis'
import { adjustValues } from '../../src/core/effects/adjust'
import { gradeUniforms, applyGradePixel, createColorGrade } from '../../src/core/effects/colorGrade'

/** A 64×64 test scene: gray ramp on the left half, colour patches on the right. */
function scene(): Uint8ClampedArray {
  const w = 64
  const d = new Uint8ClampedArray(w * w * 4)
  const patches = [
    [200, 60, 50],
    [60, 160, 70],
    [50, 80, 190],
    [220, 200, 80],
    [150, 90, 160],
    [80, 180, 190],
    [120, 120, 120],
    [230, 230, 230]
  ]
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const c = x < 32 ? [((y + 0.5) / w) * 255, ((y + 0.5) / w) * 255, ((y + 0.5) / w) * 255] : patches[Math.floor(y / 8)]
      d[i] = c[0]
      d[i + 1] = c[1]
      d[i + 2] = c[2]
      d[i + 3] = 255
    }
  return d
}

describe('colour analysis helpers', () => {
  it('Lab of white / black / mid gray', () => {
    const w = rgbToLab(1, 1, 1)
    expect(w[0]).toBeCloseTo(100, 1)
    expect(Math.abs(w[1]) + Math.abs(w[2])).toBeLessThan(0.05)
    expect(rgbToLab(0, 0, 0)[0]).toBeCloseTo(0, 5)
    expect(rgbToLab(0.5, 0.5, 0.5)[0]).toBeCloseTo(53.39, 1)
  })

  it('samples skip transparent pixels and cap the count', () => {
    const d = scene()
    for (let i = 3; i < d.length / 2; i += 4) d[i] = 0
    const px = samplePixels(d, 64, 64, 512)
    expect(px.length / 3).toBeLessThanOrEqual(600)
    expect(px.length / 3).toBeGreaterThan(150)
  })

  it('Nelder–Mead finds a quadratic minimum', () => {
    const x = minimize((v) => (v[0] - 0.3) ** 2 + 2 * (v[1] + 0.2) ** 2, [0, 0])
    expect(x[0]).toBeCloseTo(0.3, 3)
    expect(x[1]).toBeCloseTo(-0.2, 3)
  })
})

describe('Auto adjust (CO-012 / AI-025)', () => {
  // Underexposed (−1.5 EV in linear light) with a blue cast.
  const dark = (() => {
    const d = scene()
    const toLin = (c: number) => Math.pow(c / 255, 2.2)
    const toS = (c: number) => Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2) * 255
    for (let i = 0; i < d.length; i += 4) {
      const k = Math.pow(2, -1.5)
      d[i] = toS(toLin(d[i]) * k * 0.8)
      d[i + 1] = toS(toLin(d[i + 1]) * k)
      d[i + 2] = toS(toLin(d[i + 2]) * k * 1.35)
    }
    return d
  })()
  const src = samplePixels(dark, 64, 64)

  it('brings mean luma to 0.45±0.05 and R/B means within 5 %', () => {
    const before = toneStats(src)
    expect(before.meanLuma).toBeLessThan(0.34)
    const a = solveAutoAdjust(src)
    const after = toneStats(applyModel(src, adjustValues(a)))
    expect(Math.abs(after.meanLuma - 0.45)).toBeLessThan(0.05)
    const [r, , b] = after.meanRgb
    expect(Math.abs(r - b) / Math.max(r, b)).toBeLessThan(0.05)
    expect(a.exposure!).toBeGreaterThan(0.1)
    expect(a.temperature!).toBeGreaterThan(0.05) // warms the blue cast
  })

  it('a well exposed neutral scene needs little correction', () => {
    const a = solveAutoAdjust(samplePixels(scene(), 64, 64))
    expect(Math.abs(a.exposure!)).toBeLessThan(0.25)
    expect(Math.abs(a.temperature!)).toBeLessThan(0.25)
  })

  it('strength scales the solved values; empty input is neutral', () => {
    const a = solveAutoAdjust(src)
    const h = scaleSolved(a, 0.5)
    expect(h.exposure!).toBeCloseTo(a.exposure! / 2, 1)
    expect(scaleSolved(a, 0).exposure).toBe(0)
    expect(solveAutoAdjust(new Float32Array(0)).exposure).toBe(0)
  })

  it('accounts for the clip grade applied after the adjustments', () => {
    const g = createColorGrade()
    g.wheels.gamma.luma = -0.6
    const u = gradeUniforms(g)!
    const post = (p: number[]) => applyGradePixel(u, p)
    const a = solveAutoAdjust(src, null, post)
    const after = toneStats(applyModel(src, adjustValues(a), post))
    expect(Math.abs(after.meanLuma - 0.45)).toBeLessThan(0.06)
  })
})

describe('Colour match (CO-013)', () => {
  it('matches Lab channel means within 3 units of the reference', () => {
    const src = samplePixels(scene(), 64, 64)
    const refPx = applyModel(src, adjustValues({ temperature: 0.45, tint: -0.2, contrast: 0.25, exposure: -0.15, saturation: 0.3 }))
    const ref = labStats(refPx)
    const before = labStats(src)
    expect(Math.max(...before.mean.map((m, c) => Math.abs(m - ref.mean[c])))).toBeGreaterThan(5)
    const a = solveColorMatch(src, ref)
    const got = labStats(applyModel(src, adjustValues(a)))
    for (let c = 0; c < 3; c++) expect(Math.abs(got.mean[c] - ref.mean[c])).toBeLessThan(3)
    expect(a.temperature!).toBeGreaterThan(0.2)
  })

  it('matching to itself changes almost nothing', () => {
    const src = samplePixels(scene(), 64, 64)
    const a = solveColorMatch(src, labStats(src))
    for (const v of Object.values(a)) expect(Math.abs(v as number)).toBeLessThan(0.06)
  })
})
