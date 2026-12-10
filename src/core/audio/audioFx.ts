/**
 * Live audio effects of a clip (AU-061): filter (low-pass "muffled",
 * high-pass "thin", band-pass "phone / radio"), echo, reverb and distortion.
 * They run in the Web Audio mix graph (renderer features/audio/mixGraph.ts)
 * for both live playback and the offline export mix, so preview == export.
 * The filter cutoff and the wet mix are keyframable (`audio.fx.filter.cutoff`,
 * `audio.fx.mix`). Everything here is pure (tests, both players).
 */
import { evaluateProperty } from '../model/keyframes'
import type { AudibleClip, AudioFx } from '../model/types'
import type { Micros } from '../model/time'

export const FX_MIN_CUTOFF = 20
export const FX_MAX_CUTOFF = 20000
export const FX_MAX_DECAY = 6
export const FX_MAX_DELAY = 1.5

export type AudioFxPresetId = 'muffled' | 'thin' | 'radio' | 'echo' | 'room' | 'hall' | 'distortion'

/** One-click starting points for the Audio effects section. */
export const AUDIO_FX_PRESETS: { id: AudioFxPresetId; label: string; fx: AudioFx }[] = [
  { id: 'muffled', label: 'Muffled (next room)', fx: { filter: { type: 'lowpass', cutoff: 450, resonance: 0.8 } } },
  { id: 'thin', label: 'Thin (high-pass)', fx: { filter: { type: 'highpass', cutoff: 1200, resonance: 0.7 } } },
  { id: 'radio', label: 'Phone / radio', fx: { filter: { type: 'bandpass', cutoff: 1700, resonance: 1.1 }, distortion: { drive: 0.25, mix: 0.4 } } },
  { id: 'echo', label: 'Echo', fx: { echo: { delay: 0.32, feedback: 0.4, mix: 0.45 } } },
  { id: 'room', label: 'Small room', fx: { reverb: { decay: 0.8, mix: 0.3 } } },
  { id: 'hall', label: 'Concert hall', fx: { reverb: { decay: 3.2, mix: 0.45 } } },
  { id: 'distortion', label: 'Distortion', fx: { distortion: { drive: 0.7, mix: 0.8 } } }
]

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d)
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)

/** A valid effect chain (values clamped) or null when nothing is on. */
export function normalizeAudioFx(v: unknown): AudioFx | null {
  const r = obj(v)
  if (!r) return null
  const out: AudioFx = {}
  const f = obj(r.filter)
  if (f && (f.type === 'lowpass' || f.type === 'highpass' || f.type === 'bandpass'))
    out.filter = { type: f.type, cutoff: num(f.cutoff, FX_MIN_CUTOFF, FX_MAX_CUTOFF, 1000), resonance: num(f.resonance, 0.1, 12, 0.7) }
  const e = obj(r.echo)
  if (e) out.echo = { delay: num(e.delay, 0.02, FX_MAX_DELAY, 0.3), feedback: num(e.feedback, 0, 0.9, 0.4), mix: num(e.mix, 0, 1, 0.4) }
  const rv = obj(r.reverb)
  if (rv) out.reverb = { decay: num(rv.decay, 0.2, FX_MAX_DECAY, 1.5), mix: num(rv.mix, 0, 1, 0.35) }
  const d = obj(r.distortion)
  if (d) out.distortion = { drive: num(d.drive, 0, 1, 0.5), mix: num(d.mix, 0, 1, 0.7) }
  if (!out.filter && !out.echo && !out.reverb && !out.distortion) return null
  out.mix = num(r.mix, 0, 1, 1)
  return out
}

/** True when the clip has any live effect. */
export function clipHasFx(clip: AudibleClip): boolean {
  const fx = clip.audio.fx
  return !!fx && !!(fx.filter || fx.echo || fx.reverb || fx.distortion)
}

/** Filter cutoff (Hz) at clip-local time (keyframes `audio.fx.filter.cutoff` override the static value). */
export function fxCutoffAt(clip: AudibleClip, local: Micros): number {
  const base = clip.audio.fx?.filter?.cutoff ?? 1000
  const v = evaluateProperty(clip, 'audio.fx.filter.cutoff', Math.max(0, Math.min(local, clip.duration - 1)))
  return Math.max(FX_MIN_CUTOFF, Math.min(FX_MAX_CUTOFF, v ?? base))
}

/** Overall wet amount 0..1 at clip-local time (keyframes `audio.fx.mix`). */
export function fxMixAt(clip: AudibleClip, local: Micros): number {
  const v = evaluateProperty(clip, 'audio.fx.mix', Math.max(0, Math.min(local, clip.duration - 1)))
  return Math.max(0, Math.min(1, v ?? clip.audio.fx?.mix ?? 1))
}

/** How long (µs) the effects keep sounding after the input stops (echo / reverb tail), for mix pre-roll. */
export function fxTailUs(fx: AudioFx | null | undefined): Micros {
  if (!fx) return 0
  let s = 0
  if (fx.reverb) s = Math.max(s, fx.reverb.decay)
  if (fx.echo) {
    // Repeats until -60 dB.
    const fb = Math.max(0.01, Math.min(0.9, fx.echo.feedback))
    const repeats = Math.min(60, Math.ceil(Math.log(0.001) / Math.log(fb)))
    s = Math.max(s, fx.echo.delay * Math.max(1, repeats))
  }
  return Math.round(Math.min(10, s) * 1e6)
}

/** Deterministic PRNG (mulberry32) so the reverb is identical in preview and export. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const irCache = new Map<string, Float32Array[]>()

/**
 * Stereo reverb impulse response: decorrelated noise with an exponential
 * decay reaching -60 dB at `decay` seconds, a short pre-delay and darker
 * late tail. Same input → same samples (cached).
 */
export function reverbImpulse(decay: number, sampleRate: number): Float32Array[] {
  const d = Math.max(0.2, Math.min(FX_MAX_DECAY, Math.round(decay * 20) / 20))
  const key = `${sampleRate}:${d}`
  const hit = irCache.get(key)
  if (hit) return hit
  const n = Math.round(d * sampleRate)
  const pre = Math.round(0.012 * sampleRate)
  const out = [0, 1].map((ch) => {
    const rand = prng(0x5eed + ch * 7919 + Math.round(d * 100))
    const a = new Float32Array(n)
    let lp = 0
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sampleRate
      const env = Math.pow(10, (-3 * t) / d) // -60 dB at `decay`
      const white = rand() * 2 - 1
      // Darker as it decays (one-pole low-pass whose cutoff falls over time).
      const k = 0.15 + 0.8 * Math.exp(-t / (d * 0.35))
      lp += k * (white - lp)
      a[i] = lp * env
    }
    // Normalize energy so wet level ≈ dry level at mix 1.
    let e = 0
    for (let i = 0; i < n; i++) e += a[i] * a[i]
    const g = e > 0 ? 1 / Math.sqrt(e) : 0
    for (let i = 0; i < n; i++) a[i] *= g
    return a
  })
  irCache.set(key, out)
  return out
}

/** Waveshaper curve for `drive` 0..1 (tanh saturation, gain-compensated). */
export function distortionCurve(drive: number, size = 2048): Float32Array<ArrayBuffer> {
  const k = 1 + Math.max(0, Math.min(1, drive)) * 30
  const norm = Math.tanh(k)
  const c = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1
    c[i] = Math.tanh(k * x) / norm
  }
  return c
}
