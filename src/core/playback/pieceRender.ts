/**
 * Turns the decoded PCM of one audio piece into the buffer that is actually
 * played, plus the rate to play it at. Shared by live preview and offline
 * export so both hear identical samples.
 *
 *  - Plain pieces: the PCM as-is (reversed for reversed clips), played at `speed`.
 *  - Stretched pieces (speed change with kept pitch, speed curves, pitch shift):
 *    WSOLA time-stretch (core/audio/timeStretch.ts) so that, played at
 *    `playbackRate`, the buffer lasts exactly the piece's timeline span and each
 *    output sample comes from the source position the speed curve dictates.
 */
import { stretchVariable } from '../audio/timeStretch'
import { segmentSourceUs, type AudioPiece } from './audioPlan'

/** Extra source frames fetched on each side of a stretched piece so the stretcher has context at the joins. */
export const STRETCH_MARGIN_FRAMES = 4096

export interface PieceInput {
  /** Planar PCM covering source frames [firstFrame, firstFrame + length). */
  channels: Float32Array[]
  firstFrame: number
}

/** Source frame range to fetch for a piece. */
export function pieceFetchRange(piece: AudioPiece): [number, number] {
  if (!piece.stretch) return [piece.frameStart, piece.frameEnd]
  return [Math.max(0, piece.frameStart - STRETCH_MARGIN_FRAMES), piece.frameEnd + STRETCH_MARGIN_FRAMES]
}

export function renderPiece(piece: AudioPiece, input: PieceInput, sampleRate: number): { channels: Float32Array[]; playbackRate: number } {
  const off = piece.frameStart - input.firstFrame
  const n = piece.frameEnd - piece.frameStart
  if (!piece.stretch) {
    const channels = input.channels.map((ch) => {
      const out = new Float32Array(n)
      if (piece.reverse) for (let i = 0; i < n; i++) out[i] = ch[off + n - 1 - i] ?? 0
      else out.set(ch.subarray(off, off + n))
      return out
    })
    return { channels, playbackRate: piece.speed }
  }
  const rate = piece.playbackRate
  const outLen = Math.max(1, Math.round(((piece.timelineEnd - piece.timelineStart) / 1e6) * sampleRate * rate))
  const len = input.channels[0]?.length ?? 0
  const src = piece.reverse ? input.channels.map((ch) => Float32Array.from(ch).reverse()) : input.channels
  const seg = piece.segment
  // Output sample o is heard at timeline time t; the source frame there comes from the segment mapping.
  const map = (o: number) => {
    const t = piece.timelineStart + (o / (sampleRate * rate)) * 1e6
    const f = (segmentSourceUs(seg, t) * sampleRate) / 1e6 - input.firstFrame
    return piece.reverse ? len - 1 - f : f
  }
  const channels = stretchVariable(src, outLen, map, { sampleRate })
  return { channels, playbackRate: rate }
}
