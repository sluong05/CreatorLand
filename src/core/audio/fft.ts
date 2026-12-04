/** Minimal in-place iterative radix-2 FFT (complex, Float64). Used by beat detection and audio sync. */

export function nextPow2(n: number): number {
  let p = 1
  while (p < n) p <<= 1
  return p
}

/** In-place FFT of (re, im), length a power of two. `inverse` computes the unscaled inverse. */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length
  if (n !== im.length || (n & (n - 1)) !== 0) throw new Error('fft length must be a power of two')
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < half; k++) {
        const a = i + k
        const b = a + half
        const xr = re[b] * cr - im[b] * ci
        const xi = re[b] * ci + im[b] * cr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
}

/**
 * Cross-correlation r[lag] = Σ a[i] · b[i + lag] for lags in [-maxLag, maxLag],
 * returned with index lag + maxLag.
 */
export function crossCorrelate(a: ArrayLike<number>, b: ArrayLike<number>, maxLag: number): Float64Array {
  const n = nextPow2(a.length + b.length)
  const ar = new Float64Array(n)
  const ai = new Float64Array(n)
  const br = new Float64Array(n)
  const bi = new Float64Array(n)
  for (let i = 0; i < a.length; i++) ar[i] = a[i]
  for (let i = 0; i < b.length; i++) br[i] = b[i]
  fft(ar, ai)
  fft(br, bi)
  // conj(A) · B
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i]
    const im = ar[i] * bi[i] - ai[i] * br[i]
    ar[i] = r
    ai[i] = im
  }
  fft(ar, ai, true)
  const out = new Float64Array(2 * maxLag + 1)
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const idx = lag >= 0 ? lag : n + lag
    out[lag + maxLag] = idx >= 0 && idx < n ? ar[idx] / n : 0
  }
  return out
}
