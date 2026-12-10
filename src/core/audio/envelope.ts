/**
 * Clip gain envelope helpers shared by the mix (core/composition/resolve.ts
 * `clipGainAt`), the timeline volume line / fade handles and the waveform
 * drawing, so what the timeline shows is what the mix plays:
 *
 *  - linear fade in / out (`fadeGain`)
 *  - equal-power crossfade ramps under video transitions (`crossfadeGain`)
 *  - the volume line's dB <-> vertical position mapping (`dbToLinePos`)
 *  - stereo pan (StereoPannerNode semantics, `panGains`) and channel select
 *    (`channelMatrix` / `applyChannelMode`)
 */
import type { AudibleClip, AudioChannelMode } from '../model/types'
import { evaluateProperty } from '../model/keyframes'
import { clamp, type Micros } from '../model/time'
import { dbToGain, gainToDb } from './ducking'
import { MAX_CLIP_GAIN } from './limiter'

export const CHANNEL_MODES: { id: AudioChannelMode; label: string }[] = [
  { id: 'stereo', label: 'Stereo' },
  { id: 'left', label: 'Left only' },
  { id: 'right', label: 'Right only' },
  { id: 'mono', label: 'Mono mix' },
  { id: 'swap', label: 'Swap left and right' }
]

// ---------------------------------------------------------------------------
// Fades and crossfades
// ---------------------------------------------------------------------------

/** Linear fade factor at `local` µs into a span of `duration` µs. */
export function fadeGain(local: Micros, duration: Micros, fadeIn: Micros, fadeOut: Micros): number {
  let g = 1
  if (fadeIn > 0 && local < fadeIn) g *= Math.max(0, local) / fadeIn
  const remaining = duration - local
  if (fadeOut > 0 && remaining < fadeOut) g *= Math.max(0, remaining) / fadeOut
  return g
}

/** A timeline span over which a clip ramps in or out (µs). */
export interface CrossfadeSpan {
  start: Micros
  end: Micros
}

/** Equal-power ramp: sin for the incoming side, cos for the outgoing side (sum of squares = 1). */
export function equalPower(u: number, dir: 'in' | 'out'): number {
  const x = clamp(u, 0, 1) * (Math.PI / 2)
  return dir === 'in' ? Math.sin(x) : Math.cos(x)
}

/** Gain from transition crossfades at timeline time `t` (1 outside the ramps). */
export function crossfadeGain(seg: { xfadeIn?: CrossfadeSpan | null; xfadeOut?: CrossfadeSpan | null }, t: Micros): number {
  let g = 1
  const a = seg.xfadeIn
  if (a && a.end > a.start) {
    if (t < a.start) return 0
    if (t < a.end) g *= equalPower((t - a.start) / (a.end - a.start), 'in')
  }
  const b = seg.xfadeOut
  if (b && b.end > b.start) {
    if (t >= b.end) return 0
    if (t > b.start) g *= equalPower((t - b.start) / (b.end - b.start), 'out')
  }
  return g
}

/**
 * The clip's own envelope at clip-local time: volume (+ keyframes) × fades.
 * What the timeline volume line, fade ramps and waveform show (the mix
 * multiplies normalization, crossfades and ducking on top).
 */
export function clipEnvelopeGain(clip: AudibleClip, local: Micros): number {
  if (local < 0 || local >= clip.duration) return 0
  const v = evaluateProperty(clip, 'audio.volume', local) ?? clip.audio.volume
  return Math.max(0, v) * fadeGain(local, clip.duration, clip.audio.fadeIn, clip.audio.fadeOut)
}

/** Longest a fade can be given the other fade (fades never overlap). */
export function maxFadeLength(duration: Micros, otherFade: Micros): Micros {
  return Math.max(0, duration - Math.max(0, otherFade))
}

// ---------------------------------------------------------------------------
// Volume line mapping (timeline rubber band)
// ---------------------------------------------------------------------------

/** Lowest dB the line shows above the floor; below it the line sits on the bottom (silent). */
export const LINE_MIN_DB = -48
/** Top of the line's range. Louder values (Properties allows up to +34 dB) are drawn at the top. */
export const LINE_MAX_DB = 12
/** Where 0 dB sits (fraction of the height from the bottom). */
export const LINE_UNITY_POS = 0.75

/** Vertical position (0 = bottom/silent, 1 = top) of the volume line for a dB value. */
export function dbToLinePos(db: number): number {
  if (!Number.isFinite(db) || db <= LINE_MIN_DB) return 0
  if (db <= 0) return (LINE_UNITY_POS * (db - LINE_MIN_DB)) / -LINE_MIN_DB
  return Math.min(1, LINE_UNITY_POS + ((1 - LINE_UNITY_POS) * db) / LINE_MAX_DB)
}

/** Inverse of `dbToLinePos`; positions at or below 0 are -Infinity (silent). */
export function linePosToDb(pos: number): number {
  if (!(pos > 0)) return -Infinity
  if (pos <= LINE_UNITY_POS) return LINE_MIN_DB + (pos / LINE_UNITY_POS) * -LINE_MIN_DB
  return (Math.min(1, pos) - LINE_UNITY_POS) / (1 - LINE_UNITY_POS) * LINE_MAX_DB
}

/** Linear clip volume -> dB (silence = -Infinity). */
export function volumeDb(v: number): number {
  return v > 0 ? gainToDb(v) : -Infinity
}

/** dB -> linear clip volume, clamped to the clip gain range. */
export function dbVolume(db: number): number {
  return Number.isFinite(db) ? clamp(dbToGain(db), 0, MAX_CLIP_GAIN) : 0
}

/** dB readout for the timeline tooltip ("-6.0 dB", "+3.5 dB", "-inf dB"). */
export function formatDb(db: number): string {
  if (!Number.isFinite(db) || db <= LINE_MIN_DB) return '-inf dB'
  const r = Math.round(db * 10) / 10
  return `${r > 0 ? '+' : ''}${r.toFixed(1)} dB`
}

/**
 * Volume after dragging the line from `startPos` by `deltaPos` (fractions of
 * the line's height). Snaps to 0 dB within ±0.4 dB so unity is easy to hit.
 */
export function dragLineDb(startPos: number, deltaPos: number): number {
  const db = linePosToDb(clamp(startPos + deltaPos, 0, 1))
  if (Number.isFinite(db) && Math.abs(db) < 0.4) return 0
  return Number.isFinite(db) ? Math.round(db * 10) / 10 : -Infinity
}

// ---------------------------------------------------------------------------
// Pan and channel select
// ---------------------------------------------------------------------------

/**
 * Channel matrix [[LfromL, LfromR], [RfromL, RfromR]] for a channel mode,
 * applied to the decoded stereo source before pan.
 */
export function channelMatrix(mode: AudioChannelMode | undefined): [[number, number], [number, number]] {
  switch (mode) {
    case 'left':
      return [
        [1, 0],
        [1, 0]
      ]
    case 'right':
      return [
        [0, 1],
        [0, 1]
      ]
    case 'mono':
      return [
        [0.5, 0.5],
        [0.5, 0.5]
      ]
    case 'swap':
      return [
        [0, 1],
        [1, 0]
      ]
    default:
      return [
        [1, 0],
        [0, 1]
      ]
  }
}

/** Apply a channel mode to stereo (or mono) sample data. Returns new arrays (input untouched); stereo is a no-op. */
export function applyChannelMode(channels: readonly Float32Array[], mode: AudioChannelMode | undefined): Float32Array[] {
  if (!mode || mode === 'stereo' || channels.length === 0) return channels as Float32Array[]
  const l = channels[0]
  const r = channels[Math.min(1, channels.length - 1)]
  const [[ll, lr], [rl, rr]] = channelMatrix(mode)
  const outL = new Float32Array(l.length)
  const outR = new Float32Array(l.length)
  for (let i = 0; i < l.length; i++) {
    outL[i] = ll * l[i] + lr * r[i]
    outR[i] = rl * l[i] + rr * r[i]
  }
  return [outL, outR]
}

/**
 * Output of a Web Audio StereoPannerNode for a stereo input sample (TS twin
 * of the spec's equal-power stereo algorithm). Pan -1 = all left, +1 = all right.
 */
export function panStereo(l: number, r: number, pan: number): [number, number] {
  const p = clamp(pan, -1, 1)
  const x = p <= 0 ? p + 1 : p
  const gL = Math.cos((x * Math.PI) / 2)
  const gR = Math.sin((x * Math.PI) / 2)
  if (p <= 0) return [l + r * gL, r * gR]
  return [l * gL, r + l * gR]
}

/** Pan of a clip at clip-local time (keyframable as `audio.pan`, default centre). */
export function clipPanAt(clip: AudibleClip, local: Micros): number {
  const v = evaluateProperty(clip, 'audio.pan', clamp(local, 0, Math.max(0, clip.duration - 1)))
  return clamp(v ?? clip.audio.pan ?? 0, -1, 1)
}

/** True when the clip needs a panner (static pan off centre or pan keyframes). */
export function clipHasPan(clip: AudibleClip): boolean {
  return (clip.keyframes['audio.pan']?.length ?? 0) > 0 || Math.abs(clip.audio.pan ?? 0) > 1e-4
}
