/**
 * Instant scrubbing (pure helpers).
 *
 * An exact <video> seek decodes from the previous keyframe: on 4K / HDR phone
 * footage (HEVC, a keyframe about every second) that is tens of decoded frames
 * per seek, so dragging the playhead used to freeze the player until the drag
 * stopped. The preview now keeps small decoded copies of the file's keyframes
 * (each decodes on its own, fast) and, while an exact seek is still on its way,
 * shows the cached keyframe nearest to the wanted time. The exact frame replaces
 * it as soon as the seek lands. See features/preview/render/scrubFrames.ts.
 *
 * Times are µs (media time of the file, as <video>.currentTime × 1e6).
 */

/**
 * Which keyframe to decode next: the one nearest to `focus` not decoded yet,
 * within `window` µs of it. `syncPts` = presentation times of the sync samples,
 * `done` = indices into `syncPts` already decoded (or failed). -1 = nothing left.
 */
export function nextKeyframe(syncPts: ArrayLike<number>, done: ReadonlySet<number>, focus: number, window: number): number {
  let best = -1
  let bestD = Infinity
  for (let i = 0; i < syncPts.length; i++) {
    if (done.has(i)) continue
    // A keyframe shows from its own time until the next one: measure from that span.
    const start = syncPts[i]
    const end = i + 1 < syncPts.length ? syncPts[i + 1] : start
    const d = focus < start ? start - focus : focus > end ? focus - end : 0
    if (d <= window && d < bestD) {
      best = i
      bestD = d
    }
  }
  return best
}

/** Index of the last entry of ascending `pts` that is <= t (the first one when t is before all), or -1 when empty. */
export function lastAtOrBefore(pts: ArrayLike<number>, t: number): number {
  if (!pts.length) return -1
  if (pts[0] > t) return 0
  let lo = 0
  let hi = pts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (pts[mid] <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * While the exact frame for `target` isn't on screen yet: should the cached
 * keyframe at `cached` be drawn instead of the frame the element shows
 * (`shown`, null when it shows nothing yet)? Yes when the cached picture is
 * closer in time to what was asked for. Ties keep the element (full quality).
 */
export function preferScrubFrame(target: number, shown: number | null, cached: number | null): boolean {
  if (cached == null) return false
  if (shown == null) return true
  return Math.abs(cached - target) < Math.abs(shown - target)
}

/** Size of a cached copy: at most `maxWidth` wide (never upscaled), even dimensions. */
export function scrubFrameSize(width: number, height: number, maxWidth: number): { width: number; height: number } {
  const k = Math.min(1, maxWidth / Math.max(1, width))
  return { width: Math.max(2, Math.round((width * k) / 2) * 2), height: Math.max(2, Math.round((height * k) / 2) * 2) }
}
