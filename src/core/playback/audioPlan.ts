/**
 * Audio scheduling plan shared by live preview playback and offline export
 * mixing. Turns `resolveAudio()` segments into "pieces": contiguous spans of
 * decoded source PCM, each played at a known timeline time with a known rate.
 *
 * Pieces never cross a PCM chunk boundary, so the renderer can fetch and cache
 * fixed-size chunks of the decoded audio and build one AudioBuffer per piece.
 * Timeline times here are fractional µs (not rounded) so consecutive pieces of
 * one segment tile exactly with no gaps or overlaps.
 */
import type { AudioSegment } from '../composition/resolve'
import type { Micros } from '../model/time'

/** Decoded audio format used for preview/export mixing (see main/media/audioPcm.ts). */
export const PCM_SAMPLE_RATE = 48000
export const PCM_CHANNELS = 2
/** Frames per cached chunk (~1.37 s at 48 kHz). */
export const PCM_CHUNK_FRAMES = 65536

export interface AudioPiece {
  clipId: string
  mediaId: string
  segment: AudioSegment
  /** Timeline span this piece covers (fractional µs). */
  timelineStart: number
  timelineEnd: number
  /** Source PCM frame range [frameStart, frameEnd). Played backwards when `reverse`. */
  frameStart: number
  frameEnd: number
  reverse: boolean
  /** Playback rate (source seconds per timeline second). */
  speed: number
}

export interface PlanOptions {
  sampleRate?: number
  chunkFrames?: number
  /** Total frames of decoded audio per mediaId, when known (pieces past the end are dropped). */
  framesFor?: (mediaId: string) => number | undefined
}

/**
 * Pieces covering timeline window [from, to) for the given segments, sorted by
 * timeline start. Pieces partially before `from` are included whole (the caller
 * starts them with an offset).
 */
export function planAudio(segments: readonly AudioSegment[], from: Micros, to: Micros, opts: PlanOptions = {}): AudioPiece[] {
  const rate = opts.sampleRate ?? PCM_SAMPLE_RATE
  const chunk = opts.chunkFrames ?? PCM_CHUNK_FRAMES
  const out: AudioPiece[] = []
  const usToFrames = (us: number) => (us * rate) / 1e6
  for (const seg of segments) {
    const segEnd = seg.start + seg.duration
    const a = Math.max(from, seg.start)
    const b = Math.min(to, segEnd)
    if (b <= a || seg.speed <= 0) continue
    const total = opts.framesFor?.(seg.mediaId)
    // Source frame at a timeline time.
    const srcFrame = (t: number) => {
      const local = t - seg.start
      const srcUs = seg.reverse ? seg.sourceIn + (seg.duration - local) * seg.speed : seg.sourceIn + local * seg.speed
      return usToFrames(srcUs)
    }
    // Inverse: timeline time at which a source frame is reached.
    const timeAtFrame = (f: number) => {
      const srcUs = (f * 1e6) / rate
      const local = seg.reverse ? seg.duration - (srcUs - seg.sourceIn) / seg.speed : (srcUs - seg.sourceIn) / seg.speed
      return seg.start + local
    }
    // The segment's whole source span, and the part needed for [a, b).
    const segLo = Math.max(0, Math.floor(usToFrames(seg.sourceIn)))
    let segHi = Math.ceil(usToFrames(seg.sourceIn + seg.duration * seg.speed))
    if (total != null) segHi = Math.min(segHi, total)
    let f0 = srcFrame(a)
    let f1 = srcFrame(b)
    if (seg.reverse) [f0, f1] = [f1, f0]
    const lo = Math.max(segLo, Math.floor(f0))
    const hi = Math.min(segHi, Math.ceil(f1))
    if (hi <= lo) continue
    // Pieces = PCM chunks ∩ segment span. Their edges don't depend on [from, to),
    // so a piece planned by two overlapping windows is identical (callers dedupe).
    const parts: [number, number][] = []
    for (let ci = Math.floor(lo / chunk); ci * chunk < hi; ci++) {
      const s = Math.max(segLo, ci * chunk)
      const e = Math.min(segHi, (ci + 1) * chunk)
      if (e > s) parts.push([s, e])
    }
    if (seg.reverse) parts.reverse()
    for (const [s, e] of parts) {
      let ts = seg.reverse ? timeAtFrame(e) : timeAtFrame(s)
      let te = seg.reverse ? timeAtFrame(s) : timeAtFrame(e)
      // Clamp to the segment (frame rounding can poke outside by < 1 frame).
      ts = Math.max(ts, seg.start)
      te = Math.min(te, segEnd)
      if (te <= ts) continue
      out.push({
        clipId: seg.clipId,
        mediaId: seg.mediaId,
        segment: seg,
        timelineStart: ts,
        timelineEnd: te,
        frameStart: s,
        frameEnd: e,
        reverse: seg.reverse,
        speed: seg.speed
      })
    }
  }
  return out.sort((x, y) => x.timelineStart - y.timelineStart)
}

/**
 * Gain envelope for a piece, sampled every `stepUs` from `fromUs` to the
 * piece end, via the same `gainAt` that defines the mix everywhere.
 */
export function gainCurve(
  piece: AudioPiece,
  fromUs: number,
  gainAt: (seg: AudioSegment, t: Micros) => number,
  stepUs = 5000
): Float32Array {
  const start = Math.max(fromUs, piece.timelineStart)
  const span = Math.max(0, piece.timelineEnd - start)
  const n = Math.max(2, Math.ceil(span / stepUs) + 1)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    // Sample just inside the piece so the last point isn't the (silent) segment end.
    const t = Math.min(start + (span * i) / (n - 1), piece.segment.start + piece.segment.duration - 1)
    out[i] = gainAt(piece.segment, t)
  }
  return out
}
