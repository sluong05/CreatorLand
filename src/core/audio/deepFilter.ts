/**
 * Signal processing around DeepFilterNet 3 (MIT / Apache-2.0, Schröter et al.),
 * the optional neural speech-enhancement model (AU-015 / AI-013).
 *
 * The published ONNX export (`enc.onnx`, `erb_dec.onnx`, `df_dec.onnx`) only
 * holds the networks; everything around them is re-implemented here from the
 * reference library (libDF): 48 kHz, 960-point STFT with a Vorbis window and
 * 480-sample hop, 32 ERB band energies (dB, running mean-normalized) and the
 * lowest 96 complex bins (running unit-normalized) as features, then the ERB
 * gains applied to the whole spectrum and the 5-tap complex "deep filter"
 * (2 frames look-ahead) applied to the lowest 96 bins, and overlap-add synthesis.
 *
 * No ONNX import: the caller passes a `DfnRunner` that runs the three
 * networks (onnxruntime-node in the AI worker; a stand-in in tests).
 */

export const DFN = {
  sr: 48000,
  fftSize: 960,
  hop: 480,
  nbErb: 32,
  nbDf: 96,
  dfOrder: 5,
  /** Frames of look-ahead of the deep filter / conv layers. */
  lookahead: 2,
  minErbFreqs: 2,
  /** exp(-hop / sr / tau) rounded as DeepFilterNet's `get_norm_alpha` does. */
  alpha: 0.99
} as const

const FREQS = DFN.fftSize / 2 + 1 // 481

/** Outputs of the three networks for T frames. */
export interface DfnOutputs {
  /** ERB gains, T × 32. */
  mask: Float32Array
  /** Deep-filter coefficients, T × 96 × (order × 2) as [re, im] per tap. */
  coefs: Float32Array
}

/** Runs the networks on T frames of features (feat_erb T×32, feat_spec 2×T×96 = [re plane, im plane]). */
export type DfnRunner = (featErb: Float32Array, featSpec: Float32Array, frames: number) => Promise<DfnOutputs>

function freq2erb(f: number): number {
  return 9.265 * Math.log1p(f / (24.7 * 9.265))
}
function erb2freq(e: number): number {
  return 24.7 * 9.265 * (Math.exp(e / 9.265) - 1)
}

/** Width (in FFT bins) of each ERB band, as libDF's `erb_fb`. Sums to 481. */
export function erbWidths(sr = DFN.sr, fftSize = DFN.fftSize, nbBands = DFN.nbErb, minFreqs = DFN.minErbFreqs): number[] {
  const freqWidth = sr / fftSize
  const lo = freq2erb(0)
  const hi = freq2erb(sr / 2)
  const step = (hi - lo) / nbBands
  const out: number[] = []
  let prev = 0
  let over = 0
  for (let i = 1; i <= nbBands; i++) {
    const fb = Math.round(erb2freq(lo + i * step) / freqWidth)
    let n = fb - prev - over
    if (n < minFreqs) {
      over = minFreqs - n
      n = minFreqs
    } else over = 0
    out.push(n)
    prev = fb
  }
  out[nbBands - 1] += 1
  const extra = out.reduce((a, b) => a + b, 0) - (fftSize / 2 + 1)
  if (extra > 0) out[nbBands - 1] -= extra
  return out
}

/** libDF's Vorbis window (w[n]² + w[n + hop]² = 1, so analysis + synthesis reconstruct exactly). */
export function vorbisWindow(size = DFN.fftSize): Float64Array {
  const half = size / 2
  const w = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const s = Math.sin((0.5 * Math.PI * (i + 0.5)) / half)
    w[i] = Math.sin(0.5 * Math.PI * s * s)
  }
  return w
}

const ROOT_COS: Float64Array[] = []
const ROOT_SIN: Float64Array[] = []
for (const r of [2, 3, 4, 5]) {
  ROOT_COS[r] = new Float64Array(r)
  ROOT_SIN[r] = new Float64Array(r)
  for (let k = 0; k < r; k++) {
    ROOT_COS[r][k] = Math.cos((-2 * Math.PI * k) / r)
    ROOT_SIN[r][k] = Math.sin((-2 * Math.PI * k) / r)
  }
}

/** Mixed-radix complex FFT (Stockham, radices 2/3/4/5) for a fixed size; 960 is not a power of two. */
export class MixedFft {
  private readonly radices: number[] = []
  private readonly wr: Float64Array[] = []
  private readonly wi: Float64Array[] = []
  private readonly br: Float64Array
  private readonly bi: Float64Array

  constructor(readonly n: number) {
    let m = n
    for (const r of [4, 2, 3, 5]) {
      while (m % r === 0) {
        this.radices.push(r)
        m /= r
      }
    }
    if (m !== 1) throw new Error(`FFT size ${n} has a prime factor above 5`)
    let len = n
    for (const r of this.radices) {
      const sub = len / r
      const wr = new Float64Array(sub * r)
      const wi = new Float64Array(sub * r)
      for (let p = 0; p < sub; p++)
        for (let j = 0; j < r; j++) {
          const a = (-2 * Math.PI * j * p) / len
          wr[p * r + j] = Math.cos(a)
          wi[p * r + j] = Math.sin(a)
        }
      this.wr.push(wr)
      this.wi.push(wi)
      len = sub
    }
    this.br = new Float64Array(n)
    this.bi = new Float64Array(n)
  }

  /** In-place forward transform (inverse = true: unscaled inverse). */
  transform(re: Float64Array, im: Float64Array, inverse = false): void {
    const n = this.n
    let xr = re
    let xi = im
    let yr = this.br
    let yi = this.bi
    const sign = inverse ? -1 : 1
    let len = n
    let s = 1
    const ar = new Float64Array(5)
    const ai = new Float64Array(5)
    for (let st = 0; st < this.radices.length; st++) {
      const r = this.radices[st]
      const m = len / r
      const twr = this.wr[st]
      const twi = this.wi[st]
      for (let p = 0; p < m; p++) {
        for (let q = 0; q < s; q++) {
          for (let k = 0; k < r; k++) {
            ar[k] = xr[q + s * (p + k * m)]
            ai[k] = xi[q + s * (p + k * m)]
          }
          for (let j = 0; j < r; j++) {
            // Butterfly: sum_k a_k W_r^{jk}
            let sr = 0
            let si = 0
            const rc = ROOT_COS[r]
            const rs = ROOT_SIN[r]
            for (let k = 0; k < r; k++) {
              const c = rc[(j * k) % r]
              const d = sign * rs[(j * k) % r]
              sr += ar[k] * c - ai[k] * d
              si += ar[k] * d + ai[k] * c
            }
            const wre = twr[p * r + j]
            const wim = sign * twi[p * r + j]
            const o = q + s * (r * p + j)
            yr[o] = sr * wre - si * wim
            yi[o] = sr * wim + si * wre
          }
        }
      }
      const tr = xr
      const ti = xi
      xr = yr
      xi = yi
      yr = tr
      yi = ti
      len = m
      s *= r
    }
    if (xr !== re) {
      re.set(xr)
      im.set(xi)
    }
  }
}

/** Complex spectrum of T frames, T × 481 bins, [re, im] interleaved. */
export interface Spectrum {
  frames: number
  data: Float32Array
}

/** STFT as libDF `frame_analysis`: frame t windows samples [480(t−1), 480(t+1)), scaled by 1/960. */
export function analyze(x: Float32Array, fft = new MixedFft(DFN.fftSize), win = vorbisWindow()): Spectrum {
  const N = DFN.fftSize
  const H = DFN.hop
  const frames = Math.floor(x.length / H)
  const data = new Float32Array(frames * FREQS * 2)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  const norm = (2 * H) / (N * N)
  for (let t = 0; t < frames; t++) {
    const base = (t - 1) * H
    for (let i = 0; i < N; i++) {
      const idx = base + i
      re[i] = idx >= 0 && idx < x.length ? x[idx] * win[i] : 0
      im[i] = 0
    }
    fft.transform(re, im)
    const o = t * FREQS * 2
    for (let f = 0; f < FREQS; f++) {
      data[o + 2 * f] = re[f] * norm
      data[o + 2 * f + 1] = im[f] * norm
    }
  }
  return { frames, data }
}

/** Inverse of `analyze` (overlap-add). Output sample i of frame t lands at 480(t−1) + i; returns `length` samples. */
export function synthesize(spec: Spectrum, length: number, fft = new MixedFft(DFN.fftSize), win = vorbisWindow()): Float32Array {
  const N = DFN.fftSize
  const H = DFN.hop
  const out = new Float32Array(length)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let t = 0; t < spec.frames; t++) {
    const o = t * FREQS * 2
    for (let f = 0; f < FREQS; f++) {
      re[f] = spec.data[o + 2 * f]
      im[f] = spec.data[o + 2 * f + 1]
    }
    for (let f = FREQS; f < N; f++) {
      re[f] = re[N - f]
      im[f] = -im[N - f]
    }
    fft.transform(re, im, true)
    const base = (t - 1) * H
    for (let i = 0; i < N; i++) {
      const idx = base + i
      if (idx >= 0 && idx < length) out[idx] += re[i] * win[i]
    }
  }
  return out
}

/** Model inputs from a spectrum: ERB energies (dB, mean-normalized /40) and the unit-normalized low bins. */
export function features(spec: Spectrum, widths = erbWidths()): { featErb: Float32Array; featSpec: Float32Array } {
  const T = spec.frames
  const E = DFN.nbErb
  const D = DFN.nbDf
  const a = DFN.alpha
  const featErb = new Float32Array(T * E)
  const featSpec = new Float32Array(2 * T * D)
  const mean = new Float64Array(E)
  for (let b = 0; b < E; b++) mean[b] = -60 + ((-90 - -60) * b) / (E - 1)
  const unit = new Float64Array(D)
  for (let f = 0; f < D; f++) unit[f] = 0.001 + ((0.0001 - 0.001) * f) / (D - 1)
  for (let t = 0; t < T; t++) {
    const o = t * FREQS * 2
    let bin = 0
    for (let b = 0; b < E; b++) {
      let p = 0
      for (let j = 0; j < widths[b]; j++, bin++) {
        const r = spec.data[o + 2 * bin]
        const i = spec.data[o + 2 * bin + 1]
        p += r * r + i * i
      }
      const db = 10 * Math.log10(p / widths[b] + 1e-10)
      mean[b] = db * (1 - a) + mean[b] * a
      featErb[t * E + b] = (db - mean[b]) / 40
    }
    for (let f = 0; f < D; f++) {
      const r = spec.data[o + 2 * f]
      const i = spec.data[o + 2 * f + 1]
      unit[f] = Math.hypot(r, i) * (1 - a) + unit[f] * a
      const s = Math.sqrt(unit[f])
      featSpec[t * D + f] = r / s
      featSpec[T * D + t * D + f] = i / s
    }
  }
  return { featErb, featSpec }
}

/**
 * Enhanced spectrum: ERB gains on every bin, then the deep filter on the low
 * bins (taps on frames t−2..t+2 of the unprocessed spectrum). The networks'
 * outputs lag their inputs by the 2-frame conv look-ahead ("pad_mode = output"
 * in the model config), so frame t uses output frame t + 2.
 */
export function applyOutputs(spec: Spectrum, out: DfnOutputs, widths = erbWidths()): Spectrum {
  const T = spec.frames
  const E = DFN.nbErb
  const D = DFN.nbDf
  const O = DFN.dfOrder
  const L = DFN.lookahead
  const data = new Float32Array(spec.data.length)
  for (let t = 0; t < T; t++) {
    const o = t * FREQS * 2
    const m = t + L // network output frame for spectrum frame t
    if (m >= T) continue // past the end of the padding: silence
    let bin = 0
    for (let b = 0; b < E; b++) {
      const g = out.mask[m * E + b]
      for (let j = 0; j < widths[b]; j++, bin++) {
        data[o + 2 * bin] = spec.data[o + 2 * bin] * g
        data[o + 2 * bin + 1] = spec.data[o + 2 * bin + 1] * g
      }
    }
    for (let f = 0; f < D; f++) {
      let yr = 0
      let yi = 0
      for (let n = 0; n < O; n++) {
        const tt = t - (O - 1 - L) + n
        if (tt < 0 || tt >= T) continue
        const xr = spec.data[tt * FREQS * 2 + 2 * f]
        const xi = spec.data[tt * FREQS * 2 + 2 * f + 1]
        const c = ((m * D + f) * O + n) * 2
        const cr = out.coefs[c]
        const ci = out.coefs[c + 1]
        yr += xr * cr - xi * ci
        yi += xr * ci + xi * cr
      }
      data[o + 2 * f] = yr
      data[o + 2 * f + 1] = yi
    }
  }
  return { frames: T, data }
}

/** Gain floor for a strength 0..1: 0 → at most 6 dB less noise, 1 → no limit (like the afftdn mapping 6..36 dB). */
export function attenuationFloor(strength: number): number {
  const s = Math.max(0, Math.min(1, strength))
  return s >= 0.999 ? 0 : Math.pow(10, -(6 + 30 * s) / 20)
}

/**
 * Enhance one channel of 48 kHz audio. Output is sample-aligned with the input
 * (same length; the STFT and look-ahead delays are compensated).
 */
export async function enhanceBlock(x: Float32Array, run: DfnRunner, strength = 1, fft = new MixedFft(DFN.fftSize), win = vorbisWindow()): Promise<Float32Array> {
  // Pad one FFT length (as DeepFilterNet's `enhance`) plus the look-ahead, so the last samples get whole frames.
  const padded = new Float32Array(x.length + DFN.fftSize + DFN.lookahead * DFN.hop)
  padded.set(x)
  const spec = analyze(padded, fft, win)
  if (spec.frames === 0) return x.slice()
  const { featErb, featSpec } = features(spec)
  const out = await run(featErb, featSpec, spec.frames)
  const enhanced = applyOutputs(spec, out)
  const y = synthesize(enhanced, padded.length, fft, win)
  const res = y.slice(0, x.length)
  const lim = attenuationFloor(strength)
  if (lim > 0) for (let i = 0; i < res.length; i++) res[i] = res[i] * (1 - lim) + x[i] * lim
  return res
}

/** Block length and overlap for long recordings: networks are run on ≤ 20 s at a time. */
export const DFN_BLOCK = 20 * DFN.sr
export const DFN_OVERLAP = 2 * DFN.sr

/**
 * Enhance a long multi-channel recording block by block without holding it in
 * memory: `read(from, to)` returns the channels of that sample range, `write`
 * receives finished consecutive ranges in order. Each block's recurrent state
 * warms up on the 2 s before it; block joins are cross-faded over 100 ms.
 * Channels with identical samples (mono upmixed to stereo) are processed once.
 */
export async function enhanceStream(
  length: number,
  read: (from: number, to: number) => Promise<Float32Array[]>,
  write: (start: number, channels: Float32Array[]) => Promise<void>,
  run: DfnRunner,
  strength = 1,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal
): Promise<void> {
  const fft = new MixedFft(DFN.fftSize)
  const win = vorbisWindow()
  const fade = DFN.sr / 10
  let pending: Float32Array[] | null = null
  for (let start = 0; start < length; start += DFN_BLOCK) {
    if (signal?.aborted) throw new Error('Cancelled')
    const from = Math.max(0, start - DFN_OVERLAP)
    const to = Math.min(length, start + DFN_BLOCK)
    // Each block also covers the next block's fade-in region, which the next block blends into.
    const tailTo = Math.min(length, to + fade)
    const chans = await read(from, tailTo)
    const done: Float32Array[] = []
    for (let c = 0; c < chans.length; c++) {
      const same = c > 0 && chans[c].every((v, i) => v === chans[0][i])
      done.push(same ? done[0] : await enhanceBlock(chans[c], run, strength, fft, win))
    }
    const seg = done.map((y) => y.slice(start - from, to - from))
    if (pending)
      for (let c = 0; c < seg.length; c++)
        for (let i = 0; i < Math.min(fade, seg[c].length); i++) {
          const k = i / fade
          seg[c][i] = pending[c][i] * (1 - k) + seg[c][i] * k
        }
    pending = tailTo > to ? done.map((y) => y.slice(to - from, tailTo - from)) : null
    await write(start, seg)
    onProgress?.(to / length)
  }
}

/** Enhance one in-memory channel (any length; see `enhanceStream`). */
export async function enhanceSignal(x: Float32Array, run: DfnRunner, strength = 1, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Float32Array> {
  const out = new Float32Array(x.length)
  await enhanceStream(x.length, async (a, b) => [x.subarray(a, b)], async (start, [y]) => out.set(y, start), run, strength, onProgress, signal)
  return out
}
