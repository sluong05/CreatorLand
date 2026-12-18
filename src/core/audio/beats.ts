/**
 * Offline beat detection for music (beat-sync markers, cut-to-beat).
 *
 * 1. Onset strength: log-magnitude spectral flux of a mono signal (STFT,
 *    half-wave rectified, summed over bins, local mean removed).
 * 2. Tempo: autocorrelation of the onset envelope over 60–200 BPM with a
 *    mild preference for tempi near 120 BPM (log-Gaussian weighting).
 * 3. Beats: dynamic-programming beat tracker (Ellis 2007) that balances onset
 *    strength against keeping the inter-beat interval near the tempo period.
 * 4. Downbeats: in 4/4, the phase (0..3) whose beats carry the most onset energy.
 */
import { fft } from './fft'

export const BEAT_ANALYSIS_VERSION = 3

export interface BeatResult {
  bpm: number
  /** Beat times in seconds from the start of the signal. */
  beats: number[]
  /** Indexes into `beats` that start a bar. */
  downbeats: number[]
  /** Onset strength of each beat, 0..1 (relative to the loud beats of the track; AU-038). */
  strengths?: number[]
  /**
   * How clearly the beats stand out: mean onset strength on the beats ÷ mean
   * onset strength overall. Steady tones and noise score ~4–5 (the tracker
   * still finds "beats" in them), music and hits ~10–30. See MIN_BEAT_CLARITY.
   */
  clarity?: number
}

/** Below this clarity the audio has no real pulse (automatic detection keeps no beats). */
export const MIN_BEAT_CLARITY = 6

export interface OnsetEnvelope {
  /** Envelope frames per second. */
  rate: number
  values: Float32Array
}

export function onsetEnvelope(mono: Float32Array, sampleRate: number, frame = 1024, hop = 256): OnsetEnvelope {
  const nFrames = Math.max(0, Math.floor((mono.length - frame) / hop) + 1)
  const bins = frame / 2
  const win = new Float64Array(frame)
  for (let i = 0; i < frame; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame)
  const re = new Float64Array(frame)
  const im = new Float64Array(frame)
  let prev = new Float64Array(bins)
  let cur = new Float64Array(bins)
  const flux = new Float32Array(nFrames)
  for (let f = 0; f < nFrames; f++) {
    const off = f * hop
    for (let i = 0; i < frame; i++) {
      re[i] = mono[off + i] * win[i]
      im[i] = 0
    }
    fft(re, im)
    let acc = 0
    for (let k = 1; k < bins; k++) {
      const mag = Math.log1p(100 * Math.hypot(re[k], im[k]))
      cur[k] = mag
      const d = mag - prev[k]
      if (d > 0 && f > 0) acc += d
    }
    flux[f] = acc
    const t = prev
    prev = cur
    cur = t
  }
  // Remove the slowly varying mean (≈ 0.5 s window) and rectify.
  const rate = sampleRate / hop
  const w = Math.max(1, Math.round(rate * 0.25))
  const out = new Float32Array(nFrames)
  let sum = 0
  const pre = new Float64Array(nFrames + 1)
  for (let i = 0; i < nFrames; i++) pre[i + 1] = pre[i] + flux[i]
  for (let i = 0; i < nFrames; i++) {
    const a = Math.max(0, i - w)
    const b = Math.min(nFrames, i + w + 1)
    const mean = (pre[b] - pre[a]) / (b - a)
    out[i] = Math.max(0, flux[i] - mean)
    sum += out[i]
  }
  // Normalize to unit standard deviation-ish so DP weights are scale-free.
  const meanAll = sum / Math.max(1, nFrames)
  let v = 0
  for (let i = 0; i < nFrames; i++) v += (out[i] - meanAll) ** 2
  const sd = Math.sqrt(v / Math.max(1, nFrames)) || 1
  for (let i = 0; i < nFrames; i++) out[i] /= sd
  return { rate, values: out }
}

/** Tempo in BPM from an onset envelope. */
export function estimateTempo(env: OnsetEnvelope, minBpm = 60, maxBpm = 200): number {
  const { rate, values } = env
  const minLag = Math.max(1, Math.floor((60 * rate) / maxBpm))
  const maxLag = Math.min(values.length - 1, Math.ceil((60 * rate) / minBpm))
  if (maxLag <= minLag) return 120
  let best = -Infinity
  let bestLag = Math.round((60 * rate) / 120)
  const score = new Float64Array(maxLag + 2)
  for (let lag = minLag; lag <= maxLag + 1; lag++) {
    let acc = 0
    for (let i = lag; i < values.length; i++) acc += values[i] * values[i - lag]
    score[lag] = acc / (values.length - lag)
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * rate) / lag
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 1.0) ** 2)
    // Reward lags whose double also correlates (true period, not a sub-beat).
    const s = (score[lag] + 0.5 * (score[2 * lag] ?? 0)) * prior
    if (s > best) {
      best = s
      bestLag = lag
    }
  }
  // Parabolic refinement around the peak for sub-frame period precision.
  const y0 = score[bestLag - 1] ?? score[bestLag]
  const y1 = score[bestLag]
  const y2 = score[bestLag + 1] ?? score[bestLag]
  const den = y0 - 2 * y1 + y2
  const lag = den !== 0 ? bestLag + (0.5 * (y0 - y2)) / den : bestLag
  return (60 * rate) / Math.min(bestLag + 0.5, Math.max(bestLag - 0.5, lag))
}

/** Dynamic-programming beat tracking. Returns beat positions in envelope frames. */
export function trackBeats(env: OnsetEnvelope, bpm: number, tightness = 100): number[] {
  const { rate, values } = env
  const n = values.length
  if (n === 0) return []
  const period = (60 * rate) / bpm
  const score = new Float64Array(n)
  const back = new Int32Array(n).fill(-1)
  for (let t = 0; t < n; t++) {
    let best = -Infinity
    let arg = -1
    const lo = Math.max(0, Math.floor(t - 2 * period))
    const hi = Math.floor(t - period / 2)
    for (let tau = lo; tau <= hi; tau++) {
      const pen = -tightness * Math.log((t - tau) / period) ** 2
      const s = score[tau] + pen
      if (s > best) {
        best = s
        arg = tau
      }
    }
    score[t] = values[t] + (arg >= 0 ? best : 0)
    back[t] = arg
  }
  // Start from the best-scoring frame within the last period.
  let t = n - 1
  let bestEnd = -Infinity
  for (let i = Math.max(0, Math.floor(n - period)); i < n; i++) {
    if (score[i] > bestEnd) {
      bestEnd = score[i]
      t = i
    }
  }
  const beats: number[] = []
  while (t >= 0) {
    beats.push(t)
    t = back[t]
  }
  return beats.reverse()
}

/** Full analysis of a mono signal. */
export function detectBeats(mono: Float32Array, sampleRate: number): BeatResult {
  const env = onsetEnvelope(mono, sampleRate)
  if (env.values.length < env.rate * 2) return { bpm: 0, beats: [], downbeats: [] }
  const bpm = estimateTempo(env)
  const frames = trackBeats(env, bpm)
  // Refine each beat to the strongest onset within ±2 frames.
  const peaks: number[] = []
  const beats = frames.map((f) => {
    let best = f
    for (let d = -2; d <= 2; d++) {
      const i = f + d
      if (i >= 0 && i < env.values.length && env.values[i] > env.values[best]) best = i
    }
    peaks.push(Math.max(0, env.values[best] ?? 0))
    // Envelope frame i covers samples [i·hop, i·hop + frame); its onset is near the frame centre.
    return (best * 256 + 512) / sampleRate
  })
  let phase = 0
  let bestE = -Infinity
  for (let ph = 0; ph < 4; ph++) {
    let e = 0
    for (let i = ph; i < frames.length; i += 4) e += env.values[frames[i]] ?? 0
    if (e > bestE) {
      bestE = e
      phase = ph
    }
  }
  const downbeats: number[] = []
  for (let i = phase; i < beats.length; i += 4) downbeats.push(i)
  let total = 0
  for (const x of env.values) total += x
  const meanAll = total / env.values.length
  const meanBeats = peaks.reduce((a, x) => a + x, 0) / Math.max(1, peaks.length)
  const clarity = meanAll > 0 ? Math.round((meanBeats / meanAll) * 100) / 100 : 0
  return { bpm: Math.round(bpm * 10) / 10, beats, downbeats, strengths: beatStrengths(peaks), clarity }
}

/** Onset peaks → 0..1 strengths, relative to the 90th percentile (loud beats ≈ 1). */
export function beatStrengths(peaks: readonly number[]): number[] {
  if (!peaks.length) return []
  const sorted = [...peaks].sort((a, b) => a - b)
  const ref = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] || 1
  return peaks.map((v) => Math.round(Math.max(0, Math.min(1, v / ref)) * 1000) / 1000)
}
