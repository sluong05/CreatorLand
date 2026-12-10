/**
 * Whisper's log-mel features (openai/whisper audio.py): 16 kHz mono, 25 ms
 * Hann window (400), 10 ms hop (160), power spectrum, Slaney mel filters,
 * log10 with an 80 dB floor below the peak, then (x + 4) / 4.
 */

export const WHISPER_RATE = 16000
export const WHISPER_HOP = 160
const N_FFT = 400
const N_BINS = N_FFT / 2 + 1

function hzToMel(f: number): number {
  const fSp = 200 / 3
  const minLogHz = 1000
  const minLogMel = minLogHz / fSp
  const logStep = Math.log(6.4) / 27
  return f >= minLogHz ? minLogMel + Math.log(f / minLogHz) / logStep : f / fSp
}

function melToHz(m: number): number {
  const fSp = 200 / 3
  const minLogHz = 1000
  const minLogMel = minLogHz / fSp
  const logStep = Math.log(6.4) / 27
  return m >= minLogMel ? minLogHz * Math.exp(logStep * (m - minLogMel)) : fSp * m
}

const filterCache = new Map<number, Float32Array>()

/** librosa.filters.mel(sr=16000, n_fft=400, n_mels) with Slaney scale and norm: nMels × 201. */
export function melFilters(nMels: number): Float32Array {
  const hit = filterCache.get(nMels)
  if (hit) return hit
  const out = new Float32Array(nMels * N_BINS)
  const lo = hzToMel(0)
  const hi = hzToMel(WHISPER_RATE / 2)
  const pts: number[] = []
  for (let i = 0; i < nMels + 2; i++) pts.push(melToHz(lo + ((hi - lo) * i) / (nMels + 1)))
  for (let m = 0; m < nMels; m++) {
    const enorm = 2 / (pts[m + 2] - pts[m])
    for (let k = 0; k < N_BINS; k++) {
      const f = (k * WHISPER_RATE) / N_FFT
      const lower = (f - pts[m]) / (pts[m + 1] - pts[m])
      const upper = (pts[m + 2] - f) / (pts[m + 2] - pts[m + 1])
      out[m * N_BINS + k] = Math.max(0, Math.min(lower, upper)) * enorm
    }
  }
  filterCache.set(nMels, out)
  return out
}

let dft: { cos: Float64Array; sin: Float64Array; win: Float64Array } | null = null

function tables() {
  if (dft) return dft
  const cos = new Float64Array(N_BINS * N_FFT)
  const sin = new Float64Array(N_BINS * N_FFT)
  for (let k = 0; k < N_BINS; k++)
    for (let n = 0; n < N_FFT; n++) {
      const a = (2 * Math.PI * ((k * n) % N_FFT)) / N_FFT
      cos[k * N_FFT + n] = Math.cos(a)
      sin[k * N_FFT + n] = Math.sin(a)
    }
  const win = new Float64Array(N_FFT)
  for (let n = 0; n < N_FFT; n++) win[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT) // periodic Hann
  dft = { cos, sin, win }
  return dft
}

/**
 * Log-mel spectrogram of `pcm` (16 kHz). Returns `frames` = floor(len / 160)
 * columns, laid out mel-major (`data[m * frames + t]`), normalized like
 * Whisper. `frames` may be padded with `padFrames` columns of silence features
 * appended AFTER normalization (sherpa-onnx pads with zeros the same way).
 */
export function whisperLogMel(pcm: Float32Array, nMels = 80, padFrames = 0): { data: Float32Array; frames: number; total: number } {
  const { cos, sin, win } = tables()
  const filters = melFilters(nMels)
  const frames = Math.floor(pcm.length / WHISPER_HOP)
  const total = frames + padFrames
  const data = new Float32Array(nMels * total)
  const half = N_FFT / 2
  const frame = new Float64Array(N_FFT)
  const power = new Float64Array(N_BINS)
  const len = pcm.length
  // Reflect padding (torch.stft center=True).
  const at = (i: number) => {
    if (len === 1) return pcm[0]
    let j = i
    while (j < 0 || j >= len) j = j < 0 ? -j : 2 * (len - 1) - j
    return pcm[j]
  }
  let maxLog = -Infinity
  for (let t = 0; t < frames; t++) {
    const s = t * WHISPER_HOP - half
    for (let n = 0; n < N_FFT; n++) frame[n] = (s + n >= 0 && s + n < len ? pcm[s + n] : at(s + n)) * win[n]
    for (let k = 0; k < N_BINS; k++) {
      let re = 0
      let im = 0
      const o = k * N_FFT
      for (let n = 0; n < N_FFT; n++) {
        re += frame[n] * cos[o + n]
        im -= frame[n] * sin[o + n]
      }
      power[k] = re * re + im * im
    }
    for (let m = 0; m < nMels; m++) {
      let v = 0
      const o = m * N_BINS
      for (let k = 0; k < N_BINS; k++) v += filters[o + k] * power[k]
      const lg = Math.log10(Math.max(1e-10, v))
      data[m * total + t] = lg
      if (lg > maxLog) maxLog = lg
    }
  }
  const floor = maxLog - 8
  for (let m = 0; m < nMels; m++)
    for (let t = 0; t < frames; t++) {
      const i = m * total + t
      data[i] = (Math.max(data[i], floor) + 4) / 4
    }
  return { data, frames, total }
}
