/**
 * Audio-based synchronization of camera angles (multi-camera editing).
 *
 * Each recording is reduced to a loudness-change envelope at 1 kHz (rectified,
 * smoothed, log-compressed, differenced and mean-removed), which is robust to
 * different microphones and gains. The offset between two recordings is the
 * lag with the highest normalized cross-correlation.
 */
import { crossCorrelate } from './fft'

export const SYNC_ENV_RATE = 1000

/** Envelope at 1 kHz of a mono signal sampled at `sampleRate`. */
export function syncEnvelope(mono: Float32Array, sampleRate: number): Float32Array {
  const step = sampleRate / SYNC_ENV_RATE
  const n = Math.floor(mono.length / step)
  const env = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step)
    const b = Math.floor((i + 1) * step)
    let s = 0
    for (let j = a; j < b; j++) s += mono[j] * mono[j]
    env[i] = Math.log1p(1000 * Math.sqrt(s / Math.max(1, b - a)))
  }
  // Onset-like: positive differences, then remove mean.
  const out = new Float32Array(n)
  let mean = 0
  for (let i = 1; i < n; i++) {
    out[i] = Math.max(0, env[i] - env[i - 1])
    mean += out[i]
  }
  mean /= Math.max(1, n)
  for (let i = 0; i < n; i++) out[i] -= mean
  return out
}

export interface SyncResult {
  /** Seconds to add to a time in B to get the same moment in A (A time = B time + offset). */
  offsetSec: number
  /** Peak correlation divided by the next-best peak away from it; > ~1.5 is a confident match. */
  confidence: number
}

/**
 * Offset between two envelopes (from syncEnvelope). Positive = recording B
 * started later than A by `offsetSec`.
 */
export function findOffset(a: Float32Array, b: Float32Array, maxOffsetSec = 600): SyncResult {
  const maxLag = Math.min(Math.round(maxOffsetSec * SYNC_ENV_RATE), a.length + b.length)
  // r[lag] = Σ a[i] b[i + lag]; a moment at A index i matches B index i + lag, so A time = B time − lag.
  const r = crossCorrelate(a, b, maxLag)
  // Only lags where the recordings overlap are real: the FFT correlation is
  // circular, so lags past -(a.length - 1) or b.length - 1 alias real ones
  // (with similar lengths a wrong lag could tie the true peak and win).
  for (let i = 0; i < r.length; i++) {
    const lag = i - maxLag
    if (lag < -(a.length - 1) || lag > b.length - 1) r[i] = -Infinity
  }
  let best = 0
  for (let i = 1; i < r.length; i++) if (r[i] > r[best]) best = i
  // Second-best peak at least 50 ms away.
  let second = 0
  for (let i = 0; i < r.length; i++) if (Math.abs(i - best) > 50 && Number.isFinite(r[i]) && r[i] > second) second = r[i]
  const lag = best - maxLag
  return { offsetSec: -lag / SYNC_ENV_RATE, confidence: second > 0 ? r[best] / second : r[best] > 0 ? 10 : 0 }
}
