/** Cutting 16 kHz speech audio in pauses (caption blocks, word-timestamp windows). */

/** Index (in samples) of the quietest 0.4 s window in pcm[from..to), for cutting blocks between words. */
export function quietestCut(pcm: Float32Array, from: number, to: number, rate = 16000): number {
  const win = Math.round(rate * 0.4)
  let best = to
  let bestE = Infinity
  for (let i = Math.max(0, from); i + win <= Math.min(pcm.length, to); i += Math.round(win / 4)) {
    let e = 0
    for (let j = i; j < i + win; j++) e += pcm[j] * pcm[j]
    if (e < bestE) {
      bestE = e
      best = i + Math.round(win / 2)
    }
  }
  return best
}
