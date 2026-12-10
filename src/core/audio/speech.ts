/**
 * Speech detection (voice activity) for speech-driven auto-ducking.
 *
 * The main process streams a file's decoded PCM through `SpeechMeter`, which
 * measures the speech band (200 Hz – 3.5 kHz) in 20 ms frames, then
 * `detectSpeechRegions` turns those levels into spans where someone talks.
 * Results are derived data on the media asset (`MediaAsset.speech`, source µs),
 * so preview and export duck from the same spans. Clips marked
 * `audio.speech` duck music only while there is speech, so the music comes
 * back up in pauses instead of staying down for the whole clip.
 */
import type { Micros } from '../model/time'
import type { AudibleClip, MediaAsset, SpeechAnalysis } from '../model/types'
import { curvedLocalAt } from '../speed/speedCurve'

/** Bump when detection changes so stored results are recomputed. */
export const SPEECH_VERSION = 1

export const SPEECH_FRAME_US = 20_000

/** Short pauses inside a phrase are kept as speech. */
const HANGOVER_US = 250_000
/** Blips shorter than this are not speech (clicks, bumps). */
const MIN_SPEECH_US = 100_000
/** Spans are widened so ducking catches word onsets and tails. */
const PAD_BEFORE_US = 100_000
const PAD_AFTER_US = 150_000

/** RBJ biquad coefficients (normalized, a0 = 1). */
function biquad(type: 'highpass' | 'lowpass', f: number, sampleRate: number, q = Math.SQRT1_2): [number, number, number, number, number] {
  const w = (2 * Math.PI * f) / sampleRate
  const cos = Math.cos(w)
  const alpha = Math.sin(w) / (2 * q)
  const a0 = 1 + alpha
  const b1 = type === 'highpass' ? -(1 + cos) : 1 - cos
  const b0 = type === 'highpass' ? (1 + cos) / 2 : (1 - cos) / 2
  return [b0 / a0, b1 / a0, b0 / a0, (-2 * cos) / a0, (1 - alpha) / a0]
}

/**
 * Streaming speech-band level meter. Feed mono samples in any chunk sizes;
 * `levels` holds one dBFS value per 20 ms frame (filter state carries over).
 */
export class SpeechMeter {
  readonly levels: number[] = []
  private readonly frame: number
  private readonly hp: number[]
  private readonly lp: number[]
  private s = [0, 0, 0, 0, 0, 0, 0, 0] // x1 x2 y1 y2 (hp), y1 y2 z1 z2 (lp)
  private acc = 0
  private n = 0

  constructor(sampleRate: number) {
    this.frame = Math.round((sampleRate * SPEECH_FRAME_US) / 1e6)
    this.hp = biquad('highpass', 200, sampleRate)
    this.lp = biquad('lowpass', 3500, sampleRate)
  }

  push(samples: ArrayLike<number>): void {
    const [hb0, hb1, hb2, ha1, ha2] = this.hp
    const [lb0, lb1, lb2, la1, la2] = this.lp
    let [x1, x2, y1, y2, u1, u2, z1, z2] = this.s
    let acc = this.acc
    let n = this.n
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i]
      const y = hb0 * x + hb1 * x1 + hb2 * x2 - ha1 * y1 - ha2 * y2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      const z = lb0 * y + lb1 * u1 + lb2 * u2 - la1 * z1 - la2 * z2
      u2 = u1
      u1 = y
      z2 = z1
      z1 = z
      acc += z * z
      if (++n === this.frame) {
        this.levels.push(10 * Math.log10(acc / n + 1e-12))
        acc = 0
        n = 0
      }
    }
    this.s = [x1, x2, y1, y2, u1, u2, z1, z2]
    this.acc = acc
    this.n = n
  }
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))]
}

/**
 * Speech spans from per-frame speech-band levels (dBFS). Adaptive threshold:
 * above the noise floor (10th percentile) and within 35 dB of the loud parts
 * (95th percentile). Returns flat [start0, end0, start1, end1, ...] in µs.
 */
export function detectSpeechRegions(levels: readonly number[], frameUs: number = SPEECH_FRAME_US): number[] {
  const real = levels.filter((l) => l > -100)
  if (real.length < 5) return []
  const sorted = [...real].sort((a, b) => a - b)
  const floor = percentile(sorted, 0.1)
  const loud = percentile(sorted, 0.95)
  // Steady sound (hum, room tone) with nothing standing out: no speech.
  if (loud - floor < 8) return []
  const thr = Math.max(floor + 8, loud - 35, -60)
  const raw: [number, number][] = []
  let start = -1
  for (let i = 0; i <= levels.length; i++) {
    const on = i < levels.length && levels[i] > thr
    if (on && start < 0) start = i
    else if (!on && start >= 0) {
      raw.push([start * frameUs, i * frameUs])
      start = -1
    }
  }
  // Bridge short pauses, then drop blips.
  const merged: [number, number][] = []
  for (const r of raw) {
    const last = merged[merged.length - 1]
    if (last && r[0] - last[1] <= HANGOVER_US) last[1] = r[1]
    else merged.push([r[0], r[1]])
  }
  const end = levels.length * frameUs
  const out: number[] = []
  for (const [a, b] of merged) {
    if (b - a < MIN_SPEECH_US) continue
    const s = Math.max(0, a - PAD_BEFORE_US)
    const e = Math.min(end, b + PAD_AFTER_US)
    if (out.length && s <= out[out.length - 1]) out[out.length - 1] = e
    else out.push(s, e)
  }
  return out
}

/** Stored analysis for a media asset if it is current. */
export function currentSpeech(media: MediaAsset | undefined): SpeechAnalysis | undefined {
  const s = media?.speech
  return s && s.version === SPEECH_VERSION ? s : undefined
}

/** True when a speech clip still needs its media analysed. */
export function needsSpeech(media: MediaAsset | undefined, clip: AudibleClip): boolean {
  return !!clip.audio.speech && !!media && !media.missing && !currentSpeech(media)
}

/**
 * Timeline spans [start, end) where a clip plays detected speech (speed,
 * reverse and speed curves applied). Null when the media has no analysis yet:
 * callers then treat the whole clip as voice.
 */
export function clipSpeechSpans(clip: AudibleClip, media: MediaAsset | undefined): [number, number][] | null {
  const s = currentSpeech(media)
  if (!s) return null
  return clipSourceSpans(clip, s.regions)
}

/**
 * Timeline spans [start, end) where a clip plays the given SOURCE spans (flat
 * [start0, end0, ...] in source µs), with speed, reverse and speed curves
 * applied and clipped to the clip. Sorted by start. Freeze frames play none.
 */
export function clipSourceSpans(clip: AudibleClip, regions: readonly number[]): [number, number][] {
  if (clip.type === 'video' && clip.freezeFrame) return []
  const span = clip.duration * clip.speed
  const s0 = clip.sourceIn
  const s1 = clip.sourceIn + span
  const local = (src: number): number => {
    const off = Math.max(0, Math.min(span, src - s0))
    return clip.reverse ? curvedLocalAt(clip, span - off) : curvedLocalAt(clip, off)
  }
  const out: [number, number][] = []
  const r = regions
  for (let i = 0; i + 1 < r.length; i += 2) {
    const a = Math.max(r[i], s0)
    const b = Math.min(r[i + 1], s1)
    if (b <= a) continue
    let la = local(a)
    let lb = local(b)
    if (la > lb) [la, lb] = [lb, la]
    const start: Micros = Math.round(clip.start + Math.max(0, la))
    const end: Micros = Math.round(clip.start + Math.min(clip.duration, lb))
    if (end > start) out.push([start, end])
  }
  return out.sort((x, y) => x[0] - y[0])
}

/** Timeline time at which a clip plays SOURCE time `src`, or null when the clip doesn't play it. */
export function clipTimeForSource(clip: AudibleClip, src: number): Micros | null {
  if (clip.type === 'video' && clip.freezeFrame) return null
  const span = clip.duration * clip.speed
  const off = src - clip.sourceIn
  if (off < 0 || off > span) return null
  const local = clip.reverse ? curvedLocalAt(clip, span - off) : curvedLocalAt(clip, off)
  return Math.round(clip.start + Math.max(0, Math.min(clip.duration, local)))
}

/** Total seconds of detected speech in a clip (for the UI). */
export function speechSeconds(spans: readonly [number, number][]): number {
  return spans.reduce((t, [a, b]) => t + (b - a), 0) / 1e6
}
