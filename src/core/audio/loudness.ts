/**
 * Loudness normalization: turns a measured integrated loudness (from
 * `audio:analyze`, EBU R128 via FFmpeg) into a static gain that brings the
 * clip to the target, without pushing true peaks above the ceiling.
 *
 * Measurements are derived data cached on the media asset, keyed by the
 * source span and denoise setting, so trimming a clip asks for a new
 * measurement and undo/redo never needs to re-measure.
 */
import type { AudibleClip, LoudnessMeasurement, MediaAsset } from '../model/types'
import { dbToGain } from './ducking'

/** Common targets (LUFS). */
export const NORMALIZE_TARGETS = [
  { lufs: -14, label: 'Streaming (-14 LUFS)' },
  { lufs: -16, label: 'Podcast (-16 LUFS)' },
  { lufs: -23, label: 'Broadcast (-23 LUFS)' }
] as const

export const DEFAULT_NORMALIZE_TARGET = -14
/** Peaks are never pushed above this (dBTP). */
export const TRUE_PEAK_CEILING = -1
/** Largest boost normalization will apply (dB). */
export const MAX_NORMALIZE_BOOST = 24
/** Measurements kept per media asset. */
export const MAX_LOUDNESS_ENTRIES = 32

export interface LoudnessSpan {
  sourceIn: number
  sourceOut: number
  denoise: number | null
  /** Voice enhance amount (changes loudness), null when off. */
  enhance?: number | null
  /** Neural noise reduction strength (replaces `denoise`), null/absent when off. */
  neural?: number | null
  /** Vocal isolation / removal (AU-020), absent when off. */
  stem?: 'vocals' | 'music' | null
}

/** The source span (and processing) a clip's normalization needs measured. */
export function loudnessSpan(clip: Pick<AudibleClip, 'sourceIn' | 'duration' | 'speed' | 'audio'>): LoudnessSpan {
  const dn = clip.audio.denoise?.enabled ? Math.round(clip.audio.denoise.strength * 100) / 100 : null
  const ai = !!clip.audio.denoise?.ai
  return {
    sourceIn: clip.sourceIn,
    sourceOut: clip.sourceIn + clip.duration * clip.speed,
    denoise: ai ? null : dn,
    enhance: clip.audio.voiceEnhance?.enabled ? Math.round(clip.audio.voiceEnhance.amount * 100) / 100 : null,
    ...(ai && dn != null ? { neural: dn } : {}),
    ...(clip.audio.stem === 'vocals' || clip.audio.stem === 'music' ? { stem: clip.audio.stem } : {})
  }
}

export function loudnessKey(span: LoudnessSpan): string {
  // Keys without voice enhance keep their old form, so stored measurements stay valid.
  const base = `${Math.round(span.sourceIn / 1000)}:${Math.round(span.sourceOut / 1000)}:${span.denoise ?? '-'}`
  const ve = span.enhance != null ? `${base}:ve${span.enhance}` : base
  const nn = span.neural != null ? `${ve}:nn${span.neural}` : ve
  return span.stem ? `${nn}:st${span.stem === 'vocals' ? 'v' : 'm'}` : nn
}

/** Stored measurement for the clip's current span, if any. */
export function findLoudness(media: MediaAsset | undefined, clip: Pick<AudibleClip, 'sourceIn' | 'duration' | 'speed' | 'audio'>): LoudnessMeasurement | undefined {
  return media?.loudness?.[loudnessKey(loudnessSpan(clip))]
}

/** True when the clip has normalization on but no measurement for its current span. */
export function needsLoudness(media: MediaAsset | undefined, clip: AudibleClip): boolean {
  return clip.audio.normalizeLufs != null && !findLoudness(media, clip)
}

/** Media loudness map with `m` added (bounded, oldest dropped). */
export function withLoudness(media: MediaAsset, key: string, m: LoudnessMeasurement): Record<string, LoudnessMeasurement> {
  const next = { ...(media.loudness ?? {}) }
  delete next[key]
  next[key] = m
  const keys = Object.keys(next)
  for (let i = 0; i < keys.length - MAX_LOUDNESS_ENTRIES; i++) delete next[keys[i]]
  return next
}

/** Gain in dB that normalization applies (0 when off / not measured / silent). */
export function normalizeGainDb(target: number | null, m: LoudnessMeasurement | undefined | null): number {
  if (target == null || !m || m.lufs == null || !Number.isFinite(m.lufs)) return 0
  let db = target - m.lufs
  // Don't let peaks clip: limit boost to the headroom below the ceiling.
  if (Number.isFinite(m.truePeakDb)) db = Math.min(db, TRUE_PEAK_CEILING - m.truePeakDb)
  return Math.max(-60, Math.min(MAX_NORMALIZE_BOOST, db))
}

export function normalizeGain(target: number | null, m: LoudnessMeasurement | undefined | null): number {
  const db = normalizeGainDb(target, m)
  return db === 0 ? 1 : dbToGain(db)
}
