/**
 * Timing of animated images (GIF / WebP), shared by import (loop length stored
 * in `MediaAsset.animation`) and the renderer that picks frames
 * (renderer/features/preview/render/animatedImage.ts). Pure.
 */

/** Browsers show GIF frames with a 0–10 ms delay for 100 ms; do the same so timing matches other players. */
export function frameDelayUs(durationUs: number | null | undefined): number {
  return durationUs != null && durationUs > 10_000 ? durationUs : 100_000
}

/** Index of the frame showing at `t` µs into the loop (binary search). */
export function frameIndexAt(starts: readonly number[], duration: number, t: number): number {
  if (!starts.length) return -1
  const u = duration > 0 ? ((t % duration) + duration) % duration : 0
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= u) lo = mid
    else hi = mid - 1
  }
  return lo
}

