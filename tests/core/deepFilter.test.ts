import { describe, expect, it } from 'vitest'
import { DFN, MixedFft, analyze, attenuationFloor, enhanceSignal, enhanceStream, erbWidths, features, synthesize, vorbisWindow, type DfnRunner } from '../../src/core/audio/deepFilter'

/** Runner that changes nothing: unit ERB gains and a deep filter that only passes frame t. */
const identity: DfnRunner = async (_e, _s, T) => {
  const mask = new Float32Array(T * 32).fill(1)
  const coefs = new Float32Array(T * 96 * 10)
  for (let i = 0; i < T * 96; i++) coefs[i * 10 + 4] = 1
  return { mask, coefs }
}

function noise(n: number, seed = 7): Float32Array {
  let s = seed
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    x[i] = (s / 4294967296 - 0.5) * 0.5
  }
  return x
}

describe('DeepFilterNet DSP (core/audio/deepFilter.ts)', () => {
  it('mixed-radix FFT matches a direct DFT for 960 points, and inverts', () => {
    const n = 960
    const fft = new MixedFft(n)
    const x = noise(n)
    const re = Float64Array.from(x)
    const im = new Float64Array(n)
    fft.transform(re, im)
    for (const k of [0, 1, 7, 100, 480, 959]) {
      let r = 0
      let i = 0
      for (let t = 0; t < n; t++) {
        r += x[t] * Math.cos((-2 * Math.PI * k * t) / n)
        i += x[t] * Math.sin((-2 * Math.PI * k * t) / n)
      }
      expect(re[k]).toBeCloseTo(r, 8)
      expect(im[k]).toBeCloseTo(i, 8)
    }
    fft.transform(re, im, true)
    for (let t = 0; t < n; t += 97) expect(re[t] / n).toBeCloseTo(x[t], 10)
    expect(() => new MixedFft(7 * 16)).toThrow()
  })

  it('ERB bands cover the 481 bins with at least 2 bins each, narrow at the bottom', () => {
    const w = erbWidths()
    expect(w).toHaveLength(32)
    expect(w.reduce((a, b) => a + b, 0)).toBe(481)
    expect(Math.min(...w)).toBeGreaterThanOrEqual(2)
    expect(w[0]).toBe(2)
    expect(w[31]).toBeGreaterThan(w[10])
  })

  it('Vorbis window satisfies the power-complementary condition', () => {
    const w = vorbisWindow()
    for (let i = 0; i < 480; i += 37) expect(w[i] ** 2 + w[i + 480] ** 2).toBeCloseTo(1, 12)
  })

  it('analysis + synthesis reconstruct the input exactly (one hop of delay, as libDF)', () => {
    const x = noise(48000)
    const padded = new Float32Array(x.length + DFN.fftSize)
    padded.set(x)
    const y = synthesize(analyze(padded), padded.length)
    for (let i = 0; i < x.length; i += 101) expect(y[i]).toBeCloseTo(x[i], 5)
  })

  it('features are finite and normalized (ERB around 0, spec around unit scale)', () => {
    const f = features(analyze(noise(24000)))
    expect(f.featErb.every(Number.isFinite)).toBe(true)
    expect(f.featSpec.every(Number.isFinite)).toBe(true)
    const tail = f.featErb.slice(-32)
    expect(Math.max(...tail.map(Math.abs))).toBeLessThan(1)
  })

  it('an identity runner gives back the input sample-aligned (no delay), any length, blocks and stereo', async () => {
    const x = noise(48000 * 45 + 123) // > 2 blocks of 20 s
    const y = await enhanceSignal(x, identity, 1)
    let err = 0
    for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(y[i] - x[i]))
    expect(err).toBeLessThan(1e-4)
    // Identical channels are processed once.
    let runs = 0
    const counting: DfnRunner = (a, b, t) => {
      runs++
      return identity(a, b, t)
    }
    const out: Float32Array[] = []
    await enhanceStream(48000 * 3, async (a, b) => [x.subarray(a, b), x.subarray(a, b)], async (_s, ch) => void out.push(...ch), counting)
    expect(runs).toBe(1)
    expect(out).toHaveLength(2)
  })

  it('strength limits the attenuation (6 dB at 0, unlimited at 1) and a gate removes noise', async () => {
    expect(attenuationFloor(1)).toBe(0)
    expect(attenuationFloor(0)).toBeCloseTo(0.501, 2)
    const x = noise(48000)
    const mute: DfnRunner = async (_e, _s, T) => ({ mask: new Float32Array(T * 32), coefs: new Float32Array(T * 960) })
    const full = await enhanceSignal(x, mute, 1)
    expect(Math.max(...full.map(Math.abs))).toBeLessThan(1e-6)
    const half = await enhanceSignal(x, mute, 0)
    expect(half[1000] / x[1000]).toBeCloseTo(0.501, 2)
  })

  it('can be cancelled between blocks', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(enhanceSignal(noise(48000 * 30), identity, 1, undefined, ac.signal)).rejects.toThrow('Cancelled')
  })
})
