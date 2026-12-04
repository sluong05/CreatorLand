/**
 * Equalizer: a fixed 5-band layout (low shelf, three peaking bands, high
 * shelf) with presets. Bands are rendered with Web Audio BiquadFilterNodes in
 * both preview and export (same nodes, same math).
 */
import type { EqBand } from '../model/types'

export interface EqBandSpec {
  type: NonNullable<EqBand['type']>
  frequency: number
  q: number
  label: string
}

export const EQ_LAYOUT: readonly EqBandSpec[] = [
  { type: 'lowshelf', frequency: 100, q: 0.7, label: '100' },
  { type: 'peaking', frequency: 400, q: 1, label: '400' },
  { type: 'peaking', frequency: 1000, q: 1, label: '1k' },
  { type: 'peaking', frequency: 3500, q: 1, label: '3.5k' },
  { type: 'highshelf', frequency: 10000, q: 0.7, label: '10k' }
]

export const EQ_MAX_DB = 15

export const EQ_PRESETS: Record<string, { label: string; gains: [number, number, number, number, number] }> = {
  flat: { label: 'Flat', gains: [0, 0, 0, 0, 0] },
  voice: { label: 'Voice clarity', gains: [-6, -2, 1, 4, 2] },
  podcast: { label: 'Warm podcast', gains: [2, -2, 0, 3, -1] },
  bass: { label: 'Bass boost', gains: [8, 3, 0, 0, 0] },
  treble: { label: 'Treble boost', gains: [0, 0, 0, 4, 8] },
  music: { label: 'Background music', gains: [2, 0, -4, -3, 0] },
  telephone: { label: 'Telephone', gains: [-15, 0, 6, 0, -15] }
}

export function eqFromGains(gains: readonly number[]): EqBand[] {
  return EQ_LAYOUT.map((b, i) => ({ type: b.type, frequency: b.frequency, q: b.q, gain: clampDb(gains[i] ?? 0) }))
}

export function eqPreset(id: string): EqBand[] {
  const p = EQ_PRESETS[id] ?? EQ_PRESETS.flat
  return id === 'flat' ? [] : eqFromGains(p.gains)
}

/** Gains of the 5-band layout for a stored band list (missing bands = 0 dB). */
export function eqGains(bands: readonly EqBand[]): number[] {
  return EQ_LAYOUT.map((spec) => bands.find((b) => (b.type ?? 'peaking') === spec.type && Math.abs(b.frequency - spec.frequency) < 1)?.gain ?? 0)
}

/** Bands that actually change the sound (0 dB peaking/shelf bands are skipped). */
export function activeBands(bands: readonly EqBand[]): EqBand[] {
  return bands.filter((b) => {
    const t = b.type ?? 'peaking'
    return t === 'highpass' || t === 'lowpass' || Math.abs(b.gain) > 0.01
  })
}

function clampDb(v: number): number {
  return Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, Math.round(v * 10) / 10))
}
