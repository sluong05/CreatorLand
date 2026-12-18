import { describe, expect, it } from 'vitest'
import { MIN_BEAT_CLARITY, detectBeats } from '@core/audio/beats'
import { findOffset, syncEnvelope } from '@core/audio/sync'
import { stretchConstant, stretchVariable } from '@core/audio/timeStretch'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32 - 0.5
  }
}

/** Dominant frequency via zero crossings. */
function zcFreq(x: Float32Array, sr: number, from = 0.2, to = 0.8): number {
  const a = Math.floor(x.length * from)
  const b = Math.floor(x.length * to)
  let n = 0
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) n++
  return n / ((b - a) / sr)
}

describe('time stretch (pitch preserved)', () => {
  const sr = 48000
  const sine = new Float32Array(sr * 2).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / sr))
  it('2x faster keeps 440 Hz and halves length', () => {
    const [out] = stretchConstant([sine], 2, { sampleRate: sr })
    expect(out.length).toBe(sr)
    expect(Math.abs(zcFreq(out, sr) - 440)).toBeLessThan(6)
  })
  it('0.5x slower keeps 440 Hz', () => {
    const [out] = stretchConstant([sine], 0.5, { sampleRate: sr })
    expect(out.length).toBe(sr * 4)
    expect(Math.abs(zcFreq(out, sr) - 440)).toBeLessThan(6)
    // No dropouts: RMS stays near a sine's 0.707.
    let e = 0
    for (let i = sr; i < sr * 3; i++) e += out[i] * out[i]
    expect(Math.sqrt(e / (sr * 2))).toBeGreaterThan(0.6)
  })
  it('variable ramp keeps pitch', () => {
    const outLen = sr * 2
    // Rate ramps 0.5 → 1.5 (average 1): input pos = ∫ rate.
    const [out] = stretchVariable([sine], outLen, (o) => {
      const t = o / outLen
      return outLen * (0.5 * t + 0.5 * t * t)
    }, { sampleRate: sr })
    expect(Math.abs(zcFreq(out, sr) - 440)).toBeLessThan(8)
  })
})

describe('beat detection', () => {
  it('finds tempo and beat times of a 120 BPM click track with noise', () => {
    const sr = 22050
    const secs = 20
    const x = new Float32Array(sr * secs)
    const r = rng(1)
    for (let i = 0; i < x.length; i++) x[i] = 0.05 * r()
    const beatTimes: number[] = []
    for (let t = 0.25; t < secs; t += 0.5) {
      beatTimes.push(t)
      const s = Math.round(t * sr)
      const accent = beatTimes.length % 4 === 1 ? 1 : 0.6
      for (let i = 0; i < 2000 && s + i < x.length; i++) x[s + i] += accent * Math.exp(-i / 300) * Math.sin((2 * Math.PI * 180 * i) / sr) + accent * 0.5 * r() * Math.exp(-i / 100)
    }
    const res = detectBeats(x, sr)
    expect(Math.abs(res.bpm - 120)).toBeLessThan(2)
    // Most true beats have a detected beat within 35 ms.
    let hits = 0
    for (const t of beatTimes) if (res.beats.some((b) => Math.abs(b - t) < 0.035)) hits++
    expect(hits / beatTimes.length).toBeGreaterThan(0.9)
    expect(res.downbeats.length).toBeGreaterThan(5)
    // Downbeats land on the accented beats (every 4th starting at 0.25 s).
    const dbTimes = res.downbeats.map((i) => res.beats[i])
    const onAccent = dbTimes.filter((t) => Math.abs(((t - 0.25 + 0.05) % 2) - 0.05) < 0.05).length
    expect(onAccent / dbTimes.length).toBeGreaterThan(0.8)
    expect(res.clarity).toBeGreaterThan(MIN_BEAT_CLARITY)
  })
  it('a steady tone or plain noise has no clear pulse', () => {
    const sr = 22050
    const tone = new Float32Array(sr * 8)
    for (let i = 0; i < tone.length; i++) tone[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr)
    expect(detectBeats(tone, sr).clarity).toBeLessThan(MIN_BEAT_CLARITY)
    const noise = new Float32Array(sr * 8)
    const r = rng(7)
    for (let i = 0; i < noise.length; i++) noise[i] = 0.1 * r()
    expect(detectBeats(noise, sr).clarity).toBeLessThan(MIN_BEAT_CLARITY)
  })
  it('silence yields no beats', () => {
    expect(detectBeats(new Float32Array(22050), 22050).beats).toEqual([])
  })
})

describe('audio sync', () => {
  it('finds the offset between two recordings of the same events', () => {
    const sr = 8000
    const r = rng(7)
    const scene = new Float32Array(sr * 30)
    // Sparse events (claps / speech-like bursts) over background noise.
    for (let i = 0; i < scene.length; i++) scene[i] = 0.02 * r()
    const r2 = rng(3)
    for (let k = 0; k < 40; k++) {
      const s = Math.floor((r2() + 0.5) * (scene.length - 4000))
      for (let i = 0; i < 3000; i++) scene[s + i] += 0.8 * r() * Math.exp(-i / 800)
    }
    // Camera A starts at 2.000 s, camera B at 5.350 s, different gains and noise.
    const A = scene.slice(2 * sr, 25 * sr).map((v) => v * 0.7 + 0.01 * r())
    const B = scene.slice(Math.round(5.35 * sr), 28 * sr).map((v) => v * 1.6 + 0.02 * r())
    const res = findOffset(syncEnvelope(A, sr), syncEnvelope(B, sr), 20)
    // Same moment: A time = B time + 3.35
    expect(res.offsetSec).toBeCloseTo(3.35, 2)
    expect(res.confidence).toBeGreaterThan(1.3)
  })
})
