/**
 * Auto-ducking: clips marked `audio.duckUnderVoice` are lowered while clips on
 * voice-over tracks play. The envelope is computed from the timeline (where
 * voice clips are), not from the live signal, so preview and export produce
 * exactly the same result and the music starts dipping slightly BEFORE the
 * voice comes in (we know the future).
 */
import type { Micros } from '../model/time'
import type { DuckingSettings } from '../model/types'

export const DEFAULT_DUCKING: DuckingSettings = { amountDb: -12, attack: 250_000, release: 500_000 }

/** Gaps between voice clips shorter than this are bridged so the music doesn't pump. */
export const DUCK_BRIDGE_GAP: Micros = 800_000

export interface DuckEnvelope {
  /** Merged voice spans [start, end) in timeline µs, sorted. */
  regions: [number, number][]
  /** Linear gain while fully ducked (e.g. 0.25 for -12 dB). */
  floor: number
  attack: Micros
  release: Micros
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

export function gainToDb(g: number): number {
  return 20 * Math.log10(Math.max(g, 1e-9))
}

/** Sort and merge spans, bridging gaps shorter than `bridge`. */
export function mergeRegions(spans: readonly [number, number][], bridge: Micros = DUCK_BRIDGE_GAP): [number, number][] {
  const sorted = spans.filter(([a, b]) => b > a).map(([a, b]) => [a, b] as [number, number]).sort((x, y) => x[0] - y[0])
  const out: [number, number][] = []
  for (const s of sorted) {
    const last = out[out.length - 1]
    if (last && s[0] - last[1] < bridge) last[1] = Math.max(last[1], s[1])
    else out.push(s)
  }
  return out
}

export function createDuckEnvelope(voiceSpans: readonly [number, number][], settings: DuckingSettings = DEFAULT_DUCKING): DuckEnvelope | null {
  const regions = mergeRegions(voiceSpans)
  if (!regions.length) return null
  return { regions, floor: dbToGain(Math.min(0, settings.amountDb)), attack: Math.max(0, settings.attack), release: Math.max(0, settings.release) }
}

/** Ducking range the UI offers (dB), and attack/release limits (µs). */
export const DUCK_DB_MIN = -40
export const DUCK_DB_MAX = -1
export const DUCK_RAMP_MAX = 3_000_000

/** The project envelope with a clip's own depth (`audio.duckDb`, AU-022) when it has one. */
export function clipDuckEnvelope(env: DuckEnvelope | null, duckDb: number | undefined): DuckEnvelope | null {
  if (!env || duckDb === undefined || !Number.isFinite(duckDb)) return env
  return { ...env, floor: dbToGain(Math.max(DUCK_DB_MIN, Math.min(0, duckDb))) }
}

/** Sanitized ducking settings (finite, depth within range, ramps 0..3 s). */
export function sanitizeDucking(d: Partial<DuckingSettings> | undefined): DuckingSettings {
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def)
  return {
    amountDb: Math.max(DUCK_DB_MIN, Math.min(0, num(d?.amountDb, DEFAULT_DUCKING.amountDb))),
    attack: Math.round(Math.max(0, Math.min(DUCK_RAMP_MAX, num(d?.attack, DEFAULT_DUCKING.attack)))),
    release: Math.round(Math.max(0, Math.min(DUCK_RAMP_MAX, num(d?.release, DEFAULT_DUCKING.release))))
  }
}

/** Ducking depth at time t: 0 = not ducked, 1 = fully ducked. Smooth (cosine) ramps. */
export function duckDepth(env: DuckEnvelope, t: number): number {
  let d = 0
  for (const [a, b] of env.regions) {
    if (t >= a - env.attack && t < b + env.release) {
      let x: number
      if (t < a) x = env.attack > 0 ? 1 - (a - t) / env.attack : 1
      else if (t < b) x = 1
      else x = env.release > 0 ? 1 - (t - b) / env.release : 0
      x = 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)))
      if (x > d) d = x
      if (d >= 1) break
    }
    if (a - env.attack > t) break
  }
  return d
}

/** Linear gain multiplier from ducking at time t. Interpolates in dB so ramps sound even. */
export function duckGain(env: DuckEnvelope | null | undefined, t: number): number {
  if (!env) return 1
  const d = duckDepth(env, t)
  if (d <= 0) return 1
  return dbToGain(gainToDb(env.floor) * d)
}
