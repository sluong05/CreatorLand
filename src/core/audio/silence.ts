/**
 * Remove silences (auto jump-cut): find the pauses in a clip's audio and turn
 * them into timeline spans to cut.
 *
 * Main measures the speech-band level of a file in 20 ms frames (`audio:levels`,
 * the same `SpeechMeter` that drives speech-aware ducking). Frames at or below
 * the threshold are quiet. Quiet source stretches are mapped onto the timeline
 * through the clip's speed, reverse and speed curve (`clipSourceSpans`), then
 * pauses shorter than the minimum are kept, and `padding` of each pause is
 * kept next to the speech so word onsets and tails are never clipped. Cutting
 * the result is `rippleRemoveSpans` (core/timeline/rippleCut.ts).
 */
import type { Micros } from '../model/time'
import type { AudibleClip } from '../model/types'
import { clipSourceSpans, SPEECH_FRAME_US } from './speech'
import type { Span } from '../timeline/rippleCut'

export interface SilenceOptions {
  /** Speech-band level (dBFS) at or below which audio counts as silence; null = automatic. */
  thresholdDb: number | null
  /** Shortest pause that is cut (timeline µs). */
  minSilenceUs: Micros
  /** Kept on each side of a pause next to speech (timeline µs). */
  paddingUs: Micros
}

export const DEFAULT_SILENCE: SilenceOptions = { thresholdDb: null, minSilenceUs: 500_000, paddingUs: 120_000 }

/** Limits for the UI and for validating options. */
export const SILENCE_LIMITS = {
  thresholdDb: [-80, -10] as const,
  minSilenceUs: [100_000, 10_000_000] as const,
  paddingUs: [0, 1_000_000] as const
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Options with every value finite and inside its limits. */
export function sanitizeSilenceOptions(o: Partial<SilenceOptions>): SilenceOptions {
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
  const th = o.thresholdDb
  return {
    thresholdDb: th == null || !Number.isFinite(th) ? null : clamp(th, ...SILENCE_LIMITS.thresholdDb),
    minSilenceUs: Math.round(clamp(num(o.minSilenceUs, DEFAULT_SILENCE.minSilenceUs), ...SILENCE_LIMITS.minSilenceUs)),
    paddingUs: Math.round(clamp(num(o.paddingUs, DEFAULT_SILENCE.paddingUs), ...SILENCE_LIMITS.paddingUs))
  }
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))]
}

/**
 * Automatic threshold, the same rule speech detection uses: above the noise
 * floor (10th percentile) and within 35 dB of the loud parts. Null when the
 * audio is one steady level (nothing stands out as speech) or too short.
 */
export function autoSilenceThreshold(levels: readonly number[]): number | null {
  // Digital silence counts as the floor (speech detection ignores it; a pause finder must not).
  const real = levels.map((l) => (Number.isFinite(l) ? Math.max(-100, l) : -100))
  if (real.length < 5) return null
  const sorted = [...real].sort((a, b) => a - b)
  const floor = percentile(sorted, 0.1)
  const loud = percentile(sorted, 0.95)
  if (loud - floor < 8) return null
  return Math.max(floor + 8, loud - 35, -60)
}

/**
 * Quiet SOURCE spans (flat [start0, end0, ...] µs) of per-frame levels: every
 * run of frames at or below `thresholdDb`. Speech blips shorter than
 * `minSpeechUs` (clicks, bumps) count as quiet.
 */
export function quietSourceSpans(levels: readonly number[], thresholdDb: number, frameUs: number = SPEECH_FRAME_US, minSpeechUs = 60_000): number[] {
  const loud = levels.map((l) => l > thresholdDb)
  // Drop short loud blips.
  const minFrames = Math.max(1, Math.round(minSpeechUs / frameUs))
  for (let i = 0; i < loud.length; ) {
    if (!loud[i]) {
      i++
      continue
    }
    let j = i
    while (j < loud.length && loud[j]) j++
    if (j - i < minFrames) for (let k = i; k < j; k++) loud[k] = false
    i = j
  }
  const out: number[] = []
  let start = -1
  for (let i = 0; i <= loud.length; i++) {
    const quiet = i < loud.length && !loud[i]
    if (quiet && start < 0) start = i
    else if (!quiet && start >= 0) {
      out.push(start * frameUs, i * frameUs)
      start = -1
    }
  }
  return out
}

/** Sort, merge overlapping/touching spans and drop empty ones. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = spans.filter(([a, b]) => b > a).map(([a, b]) => [a, b] as Span).sort((x, y) => x[0] - y[0])
  const out: Span[] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else out.push(s)
  }
  return out
}

/**
 * Timeline spans to cut from `clip` given its media's quiet SOURCE spans:
 * pauses of at least `minSilenceUs`, each shrunk by `paddingUs` on the sides
 * that touch speech (a pause at the very start or end of the clip is cut to
 * the clip edge).
 */
export function silenceCutsFromQuiet(clip: AudibleClip, quiet: readonly number[], opts: SilenceOptions): Span[] {
  const o = sanitizeSilenceOptions(opts)
  const start = clip.start
  const end = clip.start + clip.duration
  const spans = mergeSpans(clipSourceSpans(clip, quiet))
  const out: Span[] = []
  for (const [a, b] of spans) {
    if (b - a < o.minSilenceUs) continue
    const s = a <= start ? start : a + o.paddingUs
    const e = b >= end ? end : b - o.paddingUs
    if (e - s >= 10_000) out.push([s, e])
  }
  return out
}

/** Cuts for a clip from its media's levels (null threshold = automatic). Empty when nothing stands out as speech. */
export function silenceCuts(clip: AudibleClip, levels: readonly number[], opts: SilenceOptions, frameUs: number = SPEECH_FRAME_US): Span[] {
  const thr = opts.thresholdDb ?? autoSilenceThreshold(levels)
  if (thr == null) return []
  return silenceCutsFromQuiet(clip, quietSourceSpans(levels, thr, frameUs), opts)
}

/** Total length of spans in µs. */
export function spansLength(spans: readonly Span[]): Micros {
  return spans.reduce((t, [a, b]) => t + (b - a), 0)
}
