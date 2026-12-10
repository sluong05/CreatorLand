/**
 * Word timestamps from Whisper's cross-attention (openai/whisper timing.py):
 * normalize the attention of the alignment heads over tokens, median-filter
 * it over time, average the heads, then a monotonic DTW path through
 * (tokens × audio frames) gives the frame where each token starts. Encoder
 * frames are 20 ms apart.
 */

export const SECONDS_PER_FRAME = 0.02

/**
 * Normalized, filtered, head-averaged alignment matrix.
 * `heads[h]` is (tokens × frames) row-major, already softmaxed.
 */
export function alignmentMatrix(heads: Float32Array[], tokens: number, frames: number, medianWidth = 7): Float32Array {
  const out = new Float32Array(tokens * frames)
  const tmp = new Float32Array(tokens * frames)
  const win = new Float32Array(medianWidth)
  const half = medianWidth >> 1
  for (const w of heads) {
    // z-score over tokens (per frame).
    for (let f = 0; f < frames; f++) {
      let mean = 0
      for (let t = 0; t < tokens; t++) mean += w[t * frames + f]
      mean /= tokens
      let v = 0
      for (let t = 0; t < tokens; t++) v += (w[t * frames + f] - mean) ** 2
      const std = Math.sqrt(v / tokens) || 1
      for (let t = 0; t < tokens; t++) tmp[t * frames + f] = (w[t * frames + f] - mean) / std
    }
    // Median filter over frames (reflect padding).
    for (let t = 0; t < tokens; t++) {
      const row = t * frames
      for (let f = 0; f < frames; f++) {
        for (let k = -half; k <= half; k++) {
          let j = f + k
          if (frames > 1) while (j < 0 || j >= frames) j = j < 0 ? -j : 2 * (frames - 1) - j
          else j = 0
          win[k + half] = tmp[row + j]
        }
        win.sort()
        out[row + f] += win[half] / heads.length
      }
    }
  }
  return out
}

/** DTW over cost (rows × cols); returns the path as parallel index arrays. */
export function dtw(cost: Float32Array, rows: number, cols: number): { text: Int32Array; time: Int32Array } {
  const W = cols + 1
  const acc = new Float64Array((rows + 1) * W).fill(Infinity)
  const trace = new Int8Array((rows + 1) * W).fill(-1)
  acc[0] = 0
  for (let j = 1; j <= cols; j++) {
    for (let i = 1; i <= rows; i++) {
      const c0 = acc[(i - 1) * W + j - 1]
      const c1 = acc[(i - 1) * W + j]
      const c2 = acc[i * W + j - 1]
      let c: number
      let t: number
      if (c0 < c1 && c0 < c2) {
        c = c0
        t = 0
      } else if (c1 < c0 && c1 < c2) {
        c = c1
        t = 1
      } else {
        c = c2
        t = 2
      }
      acc[i * W + j] = cost[(i - 1) * cols + j - 1] + c
      trace[i * W + j] = t
    }
  }
  for (let j = 0; j <= cols; j++) trace[j] = 2
  for (let i = 0; i <= rows; i++) trace[i * W] = 1
  const text: number[] = []
  const time: number[] = []
  let i = rows
  let j = cols
  while (i > 0 || j > 0) {
    text.push(i - 1)
    time.push(j - 1)
    const t = trace[i * W + j]
    if (t === 0) {
      i--
      j--
    } else if (t === 1) i--
    else j--
  }
  text.reverse()
  time.reverse()
  return { text: Int32Array.from(text), time: Int32Array.from(time) }
}

/**
 * Start time (seconds) of each of `n` text tokens plus one extra entry (the
 * end of the last token), from the alignment matrix rows of those tokens and
 * the end-of-text token (n + 1 rows).
 */
export function tokenBoundaries(matrix: Float32Array, rows: number, frames: number): number[] {
  const neg = new Float32Array(matrix.length)
  for (let i = 0; i < matrix.length; i++) neg[i] = -matrix[i]
  const path = dtw(neg, rows, frames)
  const jumps: number[] = []
  for (let k = 0; k < path.text.length; k++) if (k === 0 || path.text[k] !== path.text[k - 1]) jumps.push(path.time[k] * SECONDS_PER_FRAME)
  // One jump per row; the last row (end of text) marks where the last token ends.
  while (jumps.length < rows) jumps.push(jumps.length ? jumps[jumps.length - 1] : 0)
  return jumps.slice(0, rows)
}

const PREPEND = `"'“¿([{-`
const APPEND = `"'.。,，!！?？:：”)]}、`
const NO_SPACE_LANGS = new Set(['zh', 'ja', 'th', 'lo', 'my', 'yue'])

export interface TimedWord {
  text: string
  start: number
  end: number
}

/**
 * Group text tokens into words (a token beginning with a space starts a new
 * word; for languages written without spaces every token is a word), with
 * punctuation merged into its neighbour, and time each word by its tokens.
 * `tokens[i]` is the token's bytes, `bounds` has tokens.length + 1 entries.
 */
export function wordsFromTokens(tokens: Uint8Array[], bounds: number[], language?: string): TimedWord[] {
  const groups: { bytes: number[]; first: number; last: number }[] = []
  const perToken = language ? NO_SPACE_LANGS.has(language) : false
  let open = false // last group ends inside a UTF-8 character
  for (let i = 0; i < tokens.length; i++) {
    const b = tokens[i]
    const text = Buffer.from(b).toString('utf8').trim()
    const punct = text.length > 0 && /^[\p{P}\p{S}]+$/u.test(text)
    const startsWord = !open && (groups.length === 0 || b[0] === 0x20 || punct || perToken)
    if (startsWord) groups.push({ bytes: [...b], first: i, last: i })
    else {
      const g = groups[groups.length - 1]
      g.bytes.push(...b)
      g.last = i
    }
    open = Buffer.from(groups[groups.length - 1].bytes).toString('utf8').endsWith('\uFFFD')
  }
  let words = groups.map((g) => ({ text: Buffer.from(g.bytes).toString('utf8'), start: bounds[g.first], end: bounds[g.last + 1] ?? bounds[g.last] }))
  // Leading punctuation joins the next word; trailing punctuation the previous one.
  const merged: TimedWord[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const t = w.text.trim()
    if (t && [...t].every((c) => APPEND.includes(c)) && merged.length) {
      merged[merged.length - 1].text += t
      continue
    }
    if (t && [...t].every((c) => PREPEND.includes(c)) && i + 1 < words.length) {
      words = words.slice()
      words[i + 1] = { ...words[i + 1], text: (w.text.startsWith(' ') ? ' ' : '') + t + words[i + 1].text.trimStart(), start: w.start }
      continue
    }
    merged.push({ ...w })
  }
  return merged.filter((w) => w.text.trim().length > 0)
}

/**
 * Tidy DTW word times the way timing.py does: words much longer than the
 * median are cut back (DTW stretches a word across a following pause), and
 * times are kept monotonic.
 */
export function tidyWordTimes(words: TimedWord[], maxEnd: number): TimedWord[] {
  if (!words.length) return words
  const durs = words.map((w) => w.end - w.start).filter((d) => d > 0).sort((a, b) => a - b)
  const median = Math.min(0.7, durs.length ? durs[durs.length >> 1] : 0.3)
  const maxDur = Math.max(median * 2, 0.4)
  const out = words.map((w) => ({ ...w }))
  for (let i = 0; i < out.length; i++) {
    const w = out[i]
    w.start = Math.max(0, Math.min(maxEnd, w.start))
    w.end = Math.max(w.start, Math.min(maxEnd, w.end))
    if (i > 0 && w.start < out[i - 1].end) w.start = out[i - 1].end
    if (w.end < w.start) w.end = w.start
    if (w.end - w.start > maxDur) {
      // A long first word or one after a pause usually starts late; else it ends early.
      const afterPause = i === 0 || w.start - out[i - 1].end > 0.15
      if (afterPause && /[.,!?]$/.test(w.text.trim()) === false && i + 1 < out.length && out[i + 1].start - w.end < 0.05) w.start = w.end - maxDur
      else w.end = w.start + maxDur
    }
  }
  return out
}

/**
 * Snap word edges to the audio: DTW times are good to ~0.2 s and tend to run
 * late at word starts and on into the pause after a word. With a 10 ms energy
 * envelope, a word edge inside silence moves to the nearest speech, and a
 * start that lands mid-sound moves back to where that sound began (never
 * before the previous word's end). `pcm` is the window the times refer to.
 */
export function refineWithEnergy(words: TimedWord[], pcm: Float32Array, rate: number): TimedWord[] {
  const hop = Math.round(rate * 0.01)
  const n = Math.floor(pcm.length / hop)
  if (!words.length || n < 3) return words
  const env = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    let e = 0
    for (let j = f * hop; j < (f + 1) * hop; j++) e += pcm[j] * pcm[j]
    env[f] = Math.sqrt(e / hop)
  }
  const sorted = Float32Array.from(env).sort()
  const speech = sorted[Math.floor(n * 0.95)]
  const floor = sorted[Math.floor(n * 0.1)]
  // Silence: well under the speech level (−26 dB) but above the noise floor.
  const thr = Math.max(0.002, floor * 2, Math.min(speech * 0.05, (speech + floor) / 2))
  const voiced = (f: number) => f >= 0 && f < n && env[f] > thr
  const out = words.map((w) => ({ ...w }))
  for (let i = 0; i < out.length; i++) {
    const w = out[i]
    const prevEnd = i > 0 ? out[i - 1].end : 0
    const nextStart = i + 1 < out.length ? out[i + 1].start : n / 100
    let s = Math.round(w.start * 100)
    let e = Math.round(w.end * 100)
    const lo = Math.round(prevEnd * 100)
    const hi = Math.min(n, Math.round(nextStart * 100))
    let any = false
    for (let f = s; f < Math.max(e, s + 1) && !any; f++) any = voiced(f)
    if (!any) {
      // The whole word sits in a pause (DTW slips at window edges): move it onto the nearest sound in its gap.
      let f1 = Math.max(e, s + 1)
      while (f1 < hi && !voiced(f1)) f1++
      let f0 = s - 1
      while (f0 > lo && !voiced(f0)) f0--
      const fwdOk = f1 < hi
      const backOk = f0 > lo && voiced(f0)
      if (fwdOk && (!backOk || f1 - e <= s - f0)) {
        s = f1
        e = f1
        while (e < hi && voiced(e)) e++
      } else if (backOk) {
        e = f0 + 1
        s = f0
        while (s - 1 > lo && voiced(s - 1)) s--
      }
      w.start = s / 100
      w.end = Math.max(w.start, e / 100)
      continue
    }
    // Start in silence → forward to the onset (within the word).
    while (s < e - 3 && !voiced(s)) s++
    // Start mid-sound → back to where it began (at most 0.3 s, not into the previous word).
    let back = 0
    while (back < 30 && s - 1 > Math.round(prevEnd * 100) && voiced(s - 1)) {
      s--
      back++
    }
    if (back >= 30) s += back // a continuous sound: keep the DTW start
    // End in silence → back to the offset.
    while (e > s + 3 && !voiced(e - 1)) e--
    // End mid-sound → forward until the sound stops (at most 0.2 s, not into the next word).
    let fwd = 0
    while (fwd < 20 && e < Math.round(nextStart * 100) && voiced(e)) {
      e++
      fwd++
    }
    if (fwd >= 20) e -= fwd
    w.start = s / 100
    w.end = Math.max(w.start, e / 100)
  }
  return out
}
