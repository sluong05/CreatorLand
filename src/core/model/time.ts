/**
 * Time on the timeline is stored as integer microseconds (`Micros`).
 *
 * Why integers: floating-point seconds accumulate error across many split/trim
 * operations and make "is this clip exactly adjacent to that one" unreliable.
 * Microseconds are fine-grained enough for any frame rate (including 29.97 /
 * 59.94) and stay well inside Number.MAX_SAFE_INTEGER (~285 years).
 *
 * Conversions to seconds happen only at the edges (HTMLMediaElement,
 * FFmpeg arguments, display).
 */
export type Micros = number

export const US_PER_SECOND = 1_000_000

export function secondsToUs(seconds: number): Micros {
  return Math.round(seconds * US_PER_SECOND)
}

export function usToSeconds(us: Micros): number {
  return us / US_PER_SECOND
}

/** Duration of one frame at `fps`, in (fractional) microseconds. */
export function frameDurationUs(fps: number): number {
  return US_PER_SECOND / fps
}

/** Index of the frame that contains time `t`. */
export function timeToFrame(t: Micros, fps: number): number {
  // +0.5µs because frameToTime rounds to whole µs and can land just under the boundary.
  return Math.floor(((t + 0.5) * fps) / US_PER_SECOND)
}

/** Start time of frame `frame`. */
export function frameToTime(frame: number, fps: number): Micros {
  return Math.round((frame * US_PER_SECOND) / fps)
}

/** Snap a time to the start of the nearest frame boundary. */
export function snapToFrame(t: Micros, fps: number): Micros {
  return frameToTime(Math.round((t * fps) / US_PER_SECOND), fps)
}

/** Step `frames` frames from `t` (negative to go back), landing on a frame boundary. */
export function stepFrames(t: Micros, frames: number, fps: number): Micros {
  return Math.max(0, frameToTime(timeToFrame(t, fps) + frames, fps))
}

/** Timecode "HH:MM:SS:FF". */
export function formatTimecode(t: Micros, fps: number): string {
  const safe = Math.max(0, t)
  const roundFps = Math.round(fps)
  const totalFrames = timeToFrame(safe, fps)
  const ff = totalFrames % roundFps
  const totalSeconds = Math.floor(safe / US_PER_SECOND)
  const ss = totalSeconds % 60
  const mm = Math.floor(totalSeconds / 60) % 60
  const hh = Math.floor(totalSeconds / 3600)
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`
}

/** Human readable duration "M:SS" or "H:MM:SS". */
export function formatDuration(t: Micros): string {
  const totalSeconds = Math.round(Math.max(0, t) / US_PER_SECOND)
  const s = totalSeconds % 60
  const m = Math.floor(totalSeconds / 60) % 60
  const h = Math.floor(totalSeconds / 3600)
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v
}
