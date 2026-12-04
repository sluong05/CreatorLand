/**
 * Pitch-preserving time stretching (WSOLA: waveform-similarity overlap-add).
 *
 * Used when a clip's speed changes but its pitch should not (the clip's
 * `audio.preservePitch`, on by default), including smooth speed curves where
 * the rate changes continuously. Pure TypeScript so preview playback and the
 * offline export mix produce identical samples.
 */

export interface StretchOptions {
  sampleRate?: number
  /** Analysis frame length in ms (default 40). */
  frameMs?: number
  /** Similarity search radius in ms (default 12). */
  searchMs?: number
}

/**
 * Produce `outLength` samples per channel. `inputPosAt(o)` gives the (fractional)
 * input sample that should sound at output sample `o`; its slope is the local
 * playback rate. Works for constant (o ↦ o·rate) and variable rates.
 */
export function stretchVariable(
  input: readonly Float32Array[],
  outLength: number,
  inputPosAt: (o: number) => number,
  opts: StretchOptions = {}
): Float32Array[] {
  const sr = opts.sampleRate ?? 48000
  const N = Math.max(64, Math.round(((opts.frameMs ?? 40) / 1000) * sr) & ~1)
  const hop = N / 2
  const tol = Math.round(((opts.searchMs ?? 12) / 1000) * sr)
  const chs = input.length
  const inLen = input[0]?.length ?? 0
  const out = input.map(() => new Float32Array(outLength))
  const norm = new Float32Array(outLength)
  if (inLen === 0 || outLength === 0) return out
  const win = new Float32Array(N)
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)
  // Mono mix for the similarity search.
  const mono = new Float32Array(inLen)
  for (const ch of input) for (let i = 0; i < inLen; i++) mono[i] += ch[i] / chs
  const sample = (arr: Float32Array, i: number) => (i >= 0 && i < arr.length ? arr[i] : 0)

  let prevStart = Math.round(inputPosAt(0)) // input start of the previous frame
  let first = true
  for (let o = 0; o < outLength + hop; o += hop) {
    const ideal = Math.round(inputPosAt(o))
    let start = ideal
    if (!first) {
      // Natural continuation of the previous frame, compared over the overlap.
      const nat = prevStart + hop
      let best = -Infinity
      const step = tol > 64 ? 2 : 1
      for (let d = -tol; d <= tol; d += step) {
        const s = ideal + d
        let acc = 0
        for (let i = 0; i < hop; i += 2) acc += sample(mono, s + i) * sample(mono, nat + i)
        if (acc > best) {
          best = acc
          start = s
        }
      }
    }
    first = false
    for (let i = 0; i < N; i++) {
      const oi = o + i
      if (oi >= outLength) break
      const w = win[i]
      norm[oi] += w
      for (let c = 0; c < chs; c++) out[c][oi] += w * sample(input[c], start + i)
    }
    prevStart = start
  }
  for (let i = 0; i < outLength; i++) {
    const n = norm[i]
    if (n > 1e-3) for (let c = 0; c < chs; c++) out[c][i] /= n
  }
  return out
}

/** Constant-rate stretch: `rate` > 1 shortens (plays faster) without changing pitch. */
export function stretchConstant(input: readonly Float32Array[], rate: number, opts: StretchOptions = {}): Float32Array[] {
  const outLength = Math.max(0, Math.round((input[0]?.length ?? 0) / rate))
  return stretchVariable(input, outLength, (o) => o * rate, opts)
}
