/**
 * Vocal isolation / vocal removal (AU-020) around the Spleeter 2-stems
 * networks (Deezer, MIT; ONNX export by sherpa-onnx). Pure DSP, no I/O:
 *
 *   stereo 44.1 kHz → STFT (4096 Hann, hop 1024) → magnitudes of the first
 *   1024 bins in blocks of 512 frames → the two networks estimate the vocal
 *   and accompaniment magnitudes → soft (Wiener-style) masks → masked
 *   spectrum → inverse STFT.
 *
 * Bins above 1024 (≈ 11 kHz) are not seen by the networks; they get the mean
 * mask of the top quarter of the modelled band in the same frame, so cymbals
 * stay with the music and sibilants with the voice.
 */

export const SPLEETER_RATE = 44100
export const SPLEETER_FFT = 4096
export const SPLEETER_HOP = 1024
export const SPLEETER_BINS = 1024
export const SPLEETER_FRAMES = 512

export type Stem = 'vocals' | 'music'

/**
 * The networks: magnitudes (2 channels × splits × 512 frames × 1024 bins,
 * row-major) in, the estimated vocal and accompaniment magnitudes (same
 * layout) out.
 */
export type StemRunner = (magnitudes: Float32Array, splits: number) => Promise<{ vocals: Float32Array; accompaniment: Float32Array }>

// --- FFT (radix 2, size 4096) ------------------------------------------------
const N = SPLEETER_FFT
const LOG2N = 12
const rev = new Uint16Array(N)
for (let i = 0; i < N; i++) {
  let r = 0
  for (let b = 0; b < LOG2N; b++) r |= ((i >> b) & 1) << (LOG2N - 1 - b)
  rev[i] = r
}
const cosT = new Float64Array(N / 2)
const sinT = new Float64Array(N / 2)
for (let i = 0; i < N / 2; i++) {
  cosT[i] = Math.cos((2 * Math.PI * i) / N)
  sinT[i] = Math.sin((2 * Math.PI * i) / N)
}
/** Periodic Hann window. */
export const HANN = (() => {
  const w = new Float64Array(N)
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)
  return w
})()

/** In-place complex FFT (inverse = conjugate twiddles, unscaled). */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  for (let i = 0; i < N; i++) {
    const j = rev[i]
    if (j > i) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  const sign = inverse ? 1 : -1
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1
    const step = N / size
    for (let start = 0; start < N; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * step]
        const wi = sign * sinT[k * step]
        const a = start + k
        const b = a + half
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
      }
    }
  }
}

/**
 * Separate one stereo excerpt; returns the chosen stem, same length. The
 * excerpt is zero-padded by one FFT size on both sides so its edges are
 * covered by full frames.
 */
export async function separateStereo(left: Float32Array, right: Float32Array, run: StemRunner, stem: Stem): Promise<[Float32Array, Float32Array]> {
  const len = left.length
  if (right.length !== len) throw new Error('Channels differ in length')
  if (len === 0) return [new Float32Array(0), new Float32Array(0)]
  const pad = N
  const padded = len + 2 * pad
  const frames = Math.floor((padded - N) / SPLEETER_HOP) + 1
  const splits = Math.ceil(frames / SPLEETER_FRAMES)
  const T = splits * SPLEETER_FRAMES
  const half = N / 2 + 1
  const chans = [left, right]
  // Complex spectra (frames × half bins) per channel, and the model input.
  const specRe = [new Float32Array(frames * half), new Float32Array(frames * half)]
  const specIm = [new Float32Array(frames * half), new Float32Array(frames * half)]
  const mag = new Float32Array(2 * T * SPLEETER_BINS)
  const re = new Float64Array(N)
  const im = new Float64Array(N)
  for (let c = 0; c < 2; c++) {
    const x = chans[c]
    for (let t = 0; t < frames; t++) {
      const s = t * SPLEETER_HOP - pad
      for (let n = 0; n < N; n++) {
        const i = s + n
        re[n] = i >= 0 && i < len ? x[i] * HANN[n] : 0
        im[n] = 0
      }
      fft(re, im)
      const o = t * half
      for (let f = 0; f < half; f++) {
        specRe[c][o + f] = re[f]
        specIm[c][o + f] = im[f]
      }
      const mo = (c * T + t) * SPLEETER_BINS
      for (let f = 0; f < SPLEETER_BINS; f++) mag[mo + f] = Math.hypot(re[f], im[f])
    }
  }
  const est = await run(mag, splits)
  if (est.vocals.length !== mag.length || est.accompaniment.length !== mag.length) throw new Error('The separation model returned the wrong size')
  const want = stem === 'vocals' ? est.vocals : est.accompaniment
  const other = stem === 'vocals' ? est.accompaniment : est.vocals
  const out: [Float32Array, Float32Array] = [new Float32Array(len), new Float32Array(len)]
  const norm = new Float64Array(padded)
  for (let t = 0; t < frames; t++) for (let n = 0; n < N; n++) norm[t * SPLEETER_HOP + n] += HANN[n] * HANN[n]
  const acc = new Float64Array(padded)
  const mask = new Float64Array(half)
  const topFrom = Math.floor(SPLEETER_BINS * 0.75)
  for (let c = 0; c < 2; c++) {
    acc.fill(0)
    for (let t = 0; t < frames; t++) {
      const mo = (c * T + t) * SPLEETER_BINS
      let top = 0
      for (let f = 0; f < SPLEETER_BINS; f++) {
        const a = want[mo + f] ** 2
        const b = other[mo + f] ** 2
        const m = (a + 1e-10 / 2) / (a + b + 1e-10)
        mask[f] = m
        if (f >= topFrom) top += m
      }
      top /= SPLEETER_BINS - topFrom
      for (let f = SPLEETER_BINS; f < half; f++) mask[f] = top
      const o = t * half
      for (let f = 0; f < half; f++) {
        re[f] = specRe[c][o + f] * mask[f]
        im[f] = specIm[c][o + f] * mask[f]
      }
      // Hermitian completion of the real signal's spectrum.
      for (let f = half; f < N; f++) {
        re[f] = re[N - f]
        im[f] = -im[N - f]
      }
      fft(re, im, true)
      const s = t * SPLEETER_HOP
      for (let n = 0; n < N; n++) acc[s + n] += (re[n] / N) * HANN[n]
    }
    const y = out[c]
    for (let i = 0; i < len; i++) {
      const w = norm[i + pad]
      y[i] = w > 1e-8 ? acc[i + pad] / w : 0
    }
  }
  return out
}

/**
 * Streams a long recording through `separateStereo` in overlapping excerpts
 * (`segment` seconds each, `overlap` seconds shared with the next) and
 * crossfades the overlaps, so memory stays bounded and excerpt edges never
 * click. `read(start, count)` returns interleaved stereo; `write` receives
 * the separated audio in order (interleaved).
 */
export async function separateStream(
  totalFrames: number,
  read: (start: number, count: number) => Promise<Float32Array>,
  write: (interleaved: Float32Array) => Promise<void>,
  run: StemRunner,
  stem: Stem,
  opts: { segment?: number; overlap?: number; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}
): Promise<void> {
  const seg = Math.round((opts.segment ?? 30) * SPLEETER_RATE)
  const ov = Math.min(Math.round((opts.overlap ?? 1) * SPLEETER_RATE), Math.floor(seg / 4))
  let carry: [Float32Array, Float32Array] | null = null // previous excerpt's estimate of the next 2 × overlap frames
  let pos = 0 // first frame not yet written
  while (pos < totalFrames) {
    if (opts.signal?.aborted) throw new Error('Cancelled')
    // Each excerpt starts where the carried overlap starts.
    const start = pos
    const end = Math.min(totalFrames, pos + seg)
    const inter = await read(start, end - start)
    const n = Math.floor(inter.length / 2)
    const l = new Float32Array(n)
    const r = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      l[i] = inter[2 * i]
      r[i] = inter[2 * i + 1]
    }
    const [sl, sr] = await separateStereo(l, r, run, stem)
    // Blend the overlap with the previous excerpt's estimate.
    if (carry) {
      const k = Math.min(carry[0].length, n)
      for (let i = 0; i < k; i++) {
        const w = (i + 0.5) / k
        sl[i] = carry[0][i] * (1 - w) + sl[i] * w
        sr[i] = carry[1][i] * (1 - w) + sr[i] * w
      }
    }
    const last = end >= totalFrames
    // Write up to the start of the next overlap; keep the overlap for blending.
    const writeEnd = last ? n : Math.max(0, n - 2 * ov)
    const outLen = writeEnd
    const outBuf = new Float32Array(outLen * 2)
    for (let i = 0; i < outLen; i++) {
      outBuf[2 * i] = sl[i]
      outBuf[2 * i + 1] = sr[i]
    }
    await write(outBuf)
    pos = start + writeEnd
    carry = last ? null : [sl.slice(writeEnd), sr.slice(writeEnd)]
    opts.onProgress?.(Math.min(1, pos / totalFrames))
    if (last) break
  }
}
