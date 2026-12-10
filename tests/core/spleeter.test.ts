/** AU-020 vocal isolation DSP (STFT → masks → inverse STFT, streaming) with stand-in networks. */
import { describe, expect, it } from 'vitest'
import { HANN, SPLEETER_RATE, fft, separateStereo, separateStream, type StemRunner } from '../../src/core/audio/spleeter'

const identity: StemRunner = async (mag) => ({ vocals: mag.slice(), accompaniment: new Float32Array(mag.length) })
/** "Voice" = 250 Hz – 4 kHz. */
const band: StemRunner = async (mag) => {
  const v = new Float32Array(mag.length)
  const a = new Float32Array(mag.length)
  const lo = Math.round(250 / (SPLEETER_RATE / 4096))
  const hi = Math.round(4000 / (SPLEETER_RATE / 4096))
  for (let i = 0; i < mag.length; i++) {
    const f = i % 1024
    if (f >= lo && f < hi) v[i] = mag[i]
    else a[i] = mag[i]
  }
  return { vocals: v, accompaniment: a }
}

function tone(freq: number, seconds: number, amp = 0.3): Float32Array {
  const n = Math.round(seconds * SPLEETER_RATE)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / SPLEETER_RATE)
  return out
}
const rms = (x: Float32Array, from = 0, to = x.length) => {
  let e = 0
  for (let i = from; i < to; i++) e += x[i] * x[i]
  return Math.sqrt(e / Math.max(1, to - from))
}
const add = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i])

describe('spleeter DSP', () => {
  it('FFT round-trips', () => {
    const re = new Float64Array(4096).map((_, i) => Math.sin(i * 0.01) * HANN[i])
    const im = new Float64Array(4096)
    const orig = re.slice()
    fft(re, im)
    fft(re, im, true)
    for (let i = 0; i < 4096; i += 97) expect(re[i] / 4096).toBeCloseTo(orig[i], 9)
  })

  it('a full mask reconstructs the input exactly (edges included)', async () => {
    const x = add(tone(440, 1.3), tone(3000, 1.3, 0.1))
    const [l, r] = await separateStereo(x, x.map((v) => -v), identity, 'vocals')
    expect(l.length).toBe(x.length)
    let err = 0
    for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(l[i] - x[i]), Math.abs(r[i] + x[i]))
    expect(err).toBeLessThan(1e-4)
    // ... and the other stem is (nearly) silent.
    const [m] = await separateStereo(x, x, identity, 'music')
    expect(rms(m)).toBeLessThan(1e-4)
  })

  it('splits by the networks\' estimates: voice band vs the rest, both directions', async () => {
    const low = tone(100, 2)
    const mid = tone(1000, 2)
    const mix = add(low, mid)
    const [v] = await separateStereo(mix, mix, band, 'vocals')
    const [m] = await separateStereo(mix, mix, band, 'music')
    const lowIn = (y: Float32Array) => {
      // project onto the 100 Hz tone (correlation), ignoring the first/last 0.1 s
      let d = 0
      let n = 0
      for (let i = 4410; i < y.length - 4410; i++) {
        d += y[i] * low[i]
        n += low[i] * low[i]
      }
      return d / n
    }
    expect(lowIn(v)).toBeLessThan(0.03) // −30 dB
    expect(lowIn(m)).toBeGreaterThan(0.97)
    expect(rms(add(v, m).map((s, i) => s - mix[i]), 4410, mix.length - 4410)).toBeLessThan(0.01)
  })

  it('streams long audio in overlapping excerpts without seams', async () => {
    const total = Math.round(7.3 * SPLEETER_RATE)
    const x = add(tone(220, 7.3), tone(1500, 7.3, 0.2))
    const out: number[] = []
    const fractions: number[] = []
    await separateStream(
      total,
      async (start, count) => {
        const n = Math.min(count, total - start)
        const inter = new Float32Array(n * 2)
        for (let i = 0; i < n; i++) inter[2 * i] = inter[2 * i + 1] = x[start + i]
        return inter
      },
      async (inter) => {
        for (let i = 0; i < inter.length; i += 2) out.push(inter[i])
      },
      identity,
      'vocals',
      { segment: 2, overlap: 0.25, onProgress: (f) => fractions.push(f) }
    )
    expect(out.length).toBe(total)
    let err = 0
    for (let i = 0; i < total; i++) err = Math.max(err, Math.abs(out[i] - x[i]))
    expect(err).toBeLessThan(1e-4)
    expect(fractions[fractions.length - 1]).toBe(1)
  })

  it('stops when cancelled and rejects wrong-sized model output', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(separateStream(100000, async () => new Float32Array(0), async () => undefined, identity, 'vocals', { signal: ac.signal })).rejects.toThrow(/Cancelled/)
    const bad: StemRunner = async () => ({ vocals: new Float32Array(3), accompaniment: new Float32Array(3) })
    await expect(separateStereo(tone(100, 0.2), tone(100, 0.2), bad, 'vocals')).rejects.toThrow(/wrong size/)
    expect(await separateStereo(new Float32Array(0), new Float32Array(0), identity, 'vocals')).toEqual([new Float32Array(0), new Float32Array(0)])
  })
})
