import { describe, expect, it } from 'vitest'
import { bloomPasses, combPasses, directionalBlurPasses, gaussianBlurPasses, gaussLevel, zoomBlurPasses, PASS_KERNELS } from '@core/effects/blur'
import { runPassesCpu } from '@core/effects/passes'
import { applyLookCpu, pixelEffects } from '@core/effects/look'
import { createEffect } from '@core/effects/catalog'

const W = 160
const H = 120

/** Opaque black image with an opaque white square of side `s` centered at (cx, cy). */
function dot(cx = W / 2, cy = H / 2, s = 1, w = W, h = H): Float32Array {
  const d = new Float32Array(w * h * 4)
  for (let i = 0; i < w * h; i++) d[i * 4 + 3] = 1
  for (let y = Math.floor(cy - s / 2); y < Math.floor(cy - s / 2) + s; y++)
    for (let x = Math.floor(cx - s / 2); x < Math.floor(cx - s / 2) + s; x++) {
      const i = (y * w + x) * 4
      d[i] = d[i + 1] = d[i + 2] = 1
    }
  return d
}

/** Horizontal variance (px²) and total energy of the red channel around column cx on row cy. */
function rowStats(d: Float32Array, w: number, cy: number) {
  let sum = 0
  let m1 = 0
  let m2 = 0
  for (let x = 0; x < w; x++) {
    const v = d[(cy * w + x) * 4]
    sum += v
    m1 += v * (x + 0.5)
  }
  const mean = m1 / sum
  for (let x = 0; x < w; x++) m2 += d[(cy * w + x) * 4] * (x + 0.5 - mean) ** 2
  return { sum, mean, variance: m2 / sum }
}

/** Number of local maxima (plateaus count once) along a row; ghost copies show up as extra peaks. */
function peaks(d: Float32Array, w: number, cy: number, eps = 1e-4): number {
  let n = 0
  let rising = false
  for (let x = 1; x < w; x++) {
    const diff = d[(cy * w + x) * 4] - d[(cy * w + x - 1) * 4]
    if (diff > eps) rising = true
    else if (diff < -eps) {
      if (rising) n++
      rising = false
    }
  }
  return n
}

describe('Gaussian blur', () => {
  it('picks a pyramid level that leaves 2..4 texels of sigma', () => {
    expect(gaussLevel(1)).toBe(0)
    expect(gaussLevel(3.9)).toBe(0)
    expect(gaussLevel(8)).toBe(2)
    expect(gaussLevel(50)).toBe(4)
    for (const s of [4, 7, 13, 31, 100]) {
      const k = gaussLevel(s)
      expect(s / 2 ** k).toBeGreaterThanOrEqual(2)
      expect(s / 2 ** k).toBeLessThan(4)
    }
  })

  it('produces the requested sigma, one smooth peak and keeps energy, at small and large radii', () => {
    for (const sigma of [1.5, 3, 6, 12, 20]) {
      const img = dot(W / 2, H / 2, 0)
      // Make a 1 px vertical line so the row profile is the 1-D kernel.
      for (let y = 0; y < H; y++) img[(y * W + W / 2) * 4] = img[(y * W + W / 2) * 4 + 1] = img[(y * W + W / 2) * 4 + 2] = 1
      const { passes } = gaussianBlurPasses('in', 'out', W, H, sigma)
      const out = runPassesCpu(passes, img, W, H)
      const st = rowStats(out, W, H / 2)
      expect(Math.sqrt(st.variance), `sigma ${sigma}`).toBeGreaterThan(sigma * 0.92)
      expect(Math.sqrt(st.variance), `sigma ${sigma}`).toBeLessThan(sigma * 1.1)
      expect(st.sum).toBeCloseTo(1, 1)
      // Pyramid levels quantize a 1 px line's position by at most half a pixel.
      expect(Math.abs(st.mean - (W / 2 + 0.5))).toBeLessThanOrEqual(0.51)
      expect(peaks(out, W, H / 2), `sigma ${sigma}: single peak`).toBe(1)
      // Opaque stays opaque (edges clamp instead of fading out).
      expect(out[3]).toBeCloseTo(1, 5)
      expect(out[(H * W - 1) * 4 + 3]).toBeCloseTo(1, 5)
    }
  })

  it('blurs premultiplied: a transparent neighbour does not darken the colour', () => {
    const w = 32
    const h = 8
    const d = new Float32Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w / 2; x++) {
        const i = (y * w + x) * 4
        d[i] = 1
        d[i + 1] = 0.5
        d[i + 2] = 0
        d[i + 3] = 1
      }
    const out = runPassesCpu(gaussianBlurPasses('in', 'out', w, h, 3).passes, d, w, h)
    const i = (4 * w + w / 2) * 4 // first transparent column: partially covered now
    expect(out[i + 3]).toBeGreaterThan(0.2)
    expect(out[i + 3]).toBeLessThan(0.8)
    expect(out[i]).toBeCloseTo(1, 3)
    expect(out[i + 1]).toBeCloseTo(0.5, 3)
  })
})

describe('directional and zoom blur', () => {
  it('uses up to three 8-tap passes depending on streak length', () => {
    expect(combPasses(0.2)).toBe(0)
    expect(combPasses(5)).toBe(1)
    expect(combPasses(40)).toBe(2)
    expect(combPasses(300)).toBe(3)
    expect(combPasses(5000)).toBe(3)
  })

  it('a long directional blur is a smooth box (no ghost copies)', () => {
    const w = 400
    const h = 4
    const img = dot(200, 2, 1, w, h)
    for (let y = 0; y < h; y++) img[(y * w + 200) * 4] = img[(y * w + 200) * 4 + 1] = img[(y * w + 200) * 4 + 2] = 1
    const L = 200 / w // 200 px streak
    const out = runPassesCpu(directionalBlurPasses('in', 'out', w, h, L, 0).passes, img, w, h)
    const row = (x: number) => out[(2 * w + x) * 4]
    // Inside the streak the level is flat (old 12-tap blur: 12 spikes ~17 px apart).
    let lo = Infinity
    let hi = -Infinity
    for (let x = 120; x <= 280; x++) {
      lo = Math.min(lo, row(x))
      hi = Math.max(hi, row(x))
    }
    expect(hi - lo).toBeLessThan(0.15 * hi)
    expect(row(60)).toBeLessThan(1e-6)
    const st = rowStats(out, w, 2)
    expect(st.sum).toBeCloseTo(1, 2)
  })

  it('zoom blur keeps the center sharp and draws a continuous streak (no copies)', () => {
    const w = 200
    const h = 200
    const img = dot(40, 100, 2, w, h)
    for (let y = 96; y < 104; y++) for (let x = 96; x < 104; x++) img[(y * w + x) * 4] = 0.5
    const out = runPassesCpu(zoomBlurPasses('in', 'out', w, h, 0.3).passes, img, w, h)
    const at = (x: number) => out[(100 * w + x) * 4]
    expect(at(100)).toBeCloseTo(0.5, 2)
    // The dot at x≈40 smears outward to x ≈ 100 - 60 / 0.7 ≈ 14.
    let lo = Infinity
    let hi = -Infinity
    for (let x = 18; x <= 37; x++) {
      lo = Math.min(lo, at(x))
      hi = Math.max(hi, at(x))
    }
    expect(lo).toBeGreaterThan(0.4 * hi)
    expect(at(8)).toBeLessThan(1e-3)
  })
})

describe('glow (bloom)', () => {
  it('lights up around a highlight with a smooth monotonic falloff', () => {
    const img = dot(W / 2, H / 2, 4)
    const { passes } = bloomPasses('in', 'out', W, H, 0.6, 1, 0.1 * H)
    const out = runPassesCpu(passes, img, W, H)
    const row = (x: number) => out[((H / 2) * W + x) * 4]
    expect(row(W / 2 + 6)).toBeGreaterThan(0.005)
    for (let x = W / 2 + 3; x < W / 2 + 40; x++) expect(row(x + 1)).toBeLessThanOrEqual(row(x) + 1e-6)
    // Dark pixels below the threshold do not glow on their own.
    const dark = new Float32Array(W * H * 4).map((_, i) => (i % 4 === 3 ? 1 : 0.4))
    const o2 = runPassesCpu(bloomPasses('in', 'out', W, H, 0.6, 1, 10).passes, dark, W, H)
    expect(Math.abs(o2[0] - 0.4)).toBeLessThan(1e-4)
  })

  it('spills onto transparent pixels around a bright sticker', () => {
    const img = new Float32Array(W * H * 4)
    for (let y = 50; y < 70; y++)
      for (let x = 70; x < 90; x++) {
        const i = (y * W + x) * 4
        img[i] = img[i + 1] = img[i + 2] = img[i + 3] = 1
      }
    const out = runPassesCpu(bloomPasses('in', 'out', W, H, 0.5, 1.5, 12).passes, img, W, H)
    const i = (60 * W + 95) * 4
    expect(out[i + 3]).toBeGreaterThan(0.02)
    expect(out[i]).toBeCloseTo(1, 2)
  })
})

describe('looks with blur dither the 8-bit output', () => {
  it('a smooth glow gradient has no flat 8-bit bands', () => {
    const w = 256
    const h = 16
    const d = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const v = (x / (w - 1)) * 40 + 20
        d[i] = d[i + 1] = d[i + 2] = v
        d[i + 3] = 255
      }
    const e = createEffect('gaussian-blur')
    e.params.radius = 0.2
    applyLookCpu(d, w, h, { lut: null, lutMix: 0, effects: pixelEffects([e]), time: 0 })
    // With dither, neighbouring rows differ at a given column (no identical stair steps).
    let differ = 0
    for (let x = 0; x < w; x++) if (d[x * 4] !== d[(w + x) * 4]) differ++
    expect(differ).toBeGreaterThan(w * 0.08)
  })
})

describe('pass kernels', () => {
  it('every kernel has distinct keys and GLSL', () => {
    expect(new Set(PASS_KERNELS.map((k) => k.key)).size).toBe(PASS_KERNELS.length)
    for (const k of PASS_KERNELS) expect(k.glsl).toContain('return')
  })
})
