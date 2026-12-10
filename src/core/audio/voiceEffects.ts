/**
 * Voice changer (AU-023 / AU-024): a catalog of voice effects and the FFmpeg
 * filter chain each one renders with. The effect is a clip setting
 * (`AudioProps.voiceEffect`), not a new file: main bakes it into a processed
 * PCM variant of the clip's media (main/media/audioPcm.ts, like denoise), so
 * preview and export hear the same thing, and picking another effect or None
 * simply reads another (cached) variant.
 *
 * Parameters (all optional, neutral defaults):
 *  - pitch: semitones added to the effect's own pitch shift (-12..12)
 *  - timbre: -1..1, moves the voice's formants down/up (darker / brighter
 *    character) by up to 4 semitones without changing the pitch when the
 *    FFmpeg build has `rubberband`; otherwise a tone tilt
 *  - intensity: 0..1 wet/dry mix with the original voice (1 = effect only)
 */
import type { VoiceEffect } from '../model/types'

export interface VoicePresetDef {
  id: string
  label: string
  /** Pitch shift (semitones) of the effect itself. */
  pitch: number
  /** Formant shift (semitones); by default the formants follow the pitch (cartoon voices). */
  formant?: number
  /** Extra filters after the pitch/formant stage (FFmpeg filter syntax). */
  fx: string[]
}

/** Robot: zero the phase of every FFT bin (flat, buzzy voice). */
const ROBOT = "afftfilt=real='hypot(re,im)':imag='0':win_size=512:overlap=0.75"
/** Whisper: random phases keep the words, remove the pitch. */
const WHISPER = "afftfilt=real='hypot(re,im)*cos((random(0)*2-1)*2*3.14)':imag='hypot(re,im)*sin((random(1)*2-1)*2*3.14)':win_size=128:overlap=0.8"

export const VOICE_EFFECTS: readonly VoicePresetDef[] = [
  { id: 'chipmunk', label: 'Chipmunk', pitch: 7, fx: ['highpass=f=120'] },
  { id: 'deep', label: 'Deep', pitch: -5, fx: ['bass=g=3'] },
  { id: 'monster', label: 'Monster', pitch: -9, fx: ['bass=g=5', 'aecho=0.8:0.6:40:0.3', 'acrusher=bits=10:mix=0.15'] },
  { id: 'robot', label: 'Robot', pitch: 0, fx: [ROBOT, 'aecho=0.8:0.5:12:0.4'] },
  { id: 'alien', label: 'Alien', pitch: 3, fx: ['vibrato=f=7:d=0.35', 'aphaser=type=t:speed=0.6'] },
  { id: 'echo', label: 'Echo', pitch: 0, fx: ['aecho=0.8:0.85:150|300:0.4|0.22'] },
  { id: 'hall', label: 'Big hall', pitch: 0, fx: ['aecho=0.8:0.88:60|120|240|480|780:0.3|0.25|0.2|0.15|0.1'] },
  { id: 'telephone', label: 'Telephone', pitch: 0, fx: ['highpass=f=300', 'lowpass=f=3400', 'acompressor=threshold=0.1:ratio=4', 'volume=1.6'] },
  { id: 'megaphone', label: 'Megaphone', pitch: 0, fx: ['highpass=f=500', 'lowpass=f=3800', 'acrusher=bits=8:mix=0.25', 'volume=2.2'] },
  { id: 'whisper', label: 'Whisper', pitch: 0, fx: [WHISPER, 'volume=1.5'] },
  { id: 'vibrato', label: 'Shaky', pitch: 0, fx: ['vibrato=f=5:d=0.6', 'tremolo=f=4:d=0.3'] },
  // Batch 2D additions.
  { id: 'higher', label: 'Higher', pitch: 4, formant: 0, fx: [] },
  { id: 'lower', label: 'Lower', pitch: -4, formant: 0, fx: [] },
  { id: 'giant', label: 'Giant', pitch: -7, formant: -10, fx: ['bass=g=4', 'aecho=0.8:0.5:25:0.25'] },
  { id: 'vinyl', label: 'Old record', pitch: 0, fx: ['highpass=f=90', 'lowpass=f=5500', 'vibrato=f=0.6:d=0.03', "aeval='val(ch)+0.05*(random(ch)-0.5)*gt(random(ch+2),0.9993)':c=same", 'volume=1.2'] },
  { id: 'lofi', label: 'Lo-fi', pitch: 0, fx: ['highpass=f=150', 'lowpass=f=3200', 'acrusher=bits=9:mix=0.35', 'volume=1.4'] },
  { id: 'underwater', label: 'Underwater', pitch: -1, fx: ['lowpass=f=450', 'lowpass=f=600', 'vibrato=f=1.2:d=0.12', 'aecho=0.8:0.6:35:0.3', 'volume=1.8'] },
  { id: 'radio', label: 'Pocket radio', pitch: 0, fx: ['highpass=f=600', 'lowpass=f=4200', 'acompressor=threshold=0.08:ratio=6', 'acrusher=bits=10:mix=0.2', 'volume=2'] },
  { id: 'cave', label: 'Cave', pitch: 0, fx: ['lowpass=f=5000', 'aecho=0.8:0.75:180|410|650:0.45|0.3|0.18'] },
  { id: 'stadium', label: 'Stadium', pitch: 0, fx: ['highpass=f=180', 'aecho=0.8:0.9:90|230|470|760|1100:0.35|0.3|0.24|0.17|0.12'] },
  { id: 'battery', label: 'Low battery', pitch: -2, fx: ['lowpass=f=3000', 'vibrato=f=3:d=0.25', 'tremolo=f=7:d=0.5'] },
  { id: 'distorted', label: 'Distorted', pitch: 0, fx: ['volume=8', 'asoftclip=type=atan', 'volume=0.45', 'lowpass=f=7000'] },
  { id: 'electronic', label: 'Electronic', pitch: 0, fx: [ROBOT, 'chorus=0.6:0.9:25|35:0.4|0.3:0.4|0.6:2|1.5'] },
  { id: 'tremble', label: 'Tremble', pitch: 0, fx: ['tremolo=f=9:d=0.6', 'vibrato=f=9:d=0.15'] },
  { id: 'ghost', label: 'Ghost', pitch: 2, fx: [WHISPER, 'highpass=f=250', 'aecho=0.8:0.8:220|440:0.4|0.25', 'volume=1.6'] },
  { id: 'choir', label: 'Choir', pitch: 0, fx: ['chorus=0.6:0.9:50|60|40:0.4|0.32|0.3:0.25|0.4|0.3:2|2.3|1.3'] },
  { id: 'jet', label: 'Jet', pitch: 0, fx: ['flanger=delay=3:depth=6:regen=40:speed=0.4'] }
]

const BY_ID = new Map(VOICE_EFFECTS.map((v) => [v.id, v]))

export function voicePreset(id: string): VoicePresetDef | undefined {
  return BY_ID.get(id)
}

export const VOICE_PITCH_RANGE = 12
/** Formant shift (semitones) at timbre ±1. */
export const VOICE_TIMBRE_SEMITONES = 4

const q = (v: number, step: number) => Math.round(v / step) * step
const clampN = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d)

/**
 * A valid voice effect, or null (unknown preset / not an object). Values are
 * clamped and quantized (pitch 0.5 st, timbre and intensity 0.05) so the
 * processed-audio cache doesn't fill with near-identical variants.
 */
export function normalizeVoiceEffect(v: unknown): VoiceEffect | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  if (typeof r.preset !== 'string' || !BY_ID.has(r.preset)) return null
  return {
    preset: r.preset,
    pitch: q(clampN(r.pitch, -VOICE_PITCH_RANGE, VOICE_PITCH_RANGE, 0), 0.5),
    timbre: Math.round(q(clampN(r.timbre, -1, 1, 0), 0.05) * 100) / 100,
    intensity: Math.round(q(clampN(r.intensity, 0, 1, 1), 0.05) * 100) / 100
  }
}

/** Short stable cache key of a (normalized) voice effect. */
export function voiceEffectKey(v: VoiceEffect): string {
  return `${v.preset}_p${Math.round(v.pitch * 2)}_t${Math.round(v.timbre * 100)}_i${Math.round(v.intensity * 100)}`
}

const RATE = 48000

/** atempo stages (each 0.5..2) for an overall tempo factor. */
function atempo(factor: number): string[] {
  const out: string[] = []
  let t = factor
  while (t < 0.5) {
    out.push('atempo=0.5')
    t /= 0.5
  }
  while (t > 2) {
    out.push('atempo=2')
    t /= 2
  }
  if (Math.abs(t - 1) > 1e-6) out.push(`atempo=${t.toFixed(6)}`)
  return out
}

/**
 * Pitch/formant stage. With rubberband the formants move by `formant`
 * semitones and the pitch by `pitch`, independently. Without it, pitch uses
 * asetrate + atempo (formants follow the pitch) and a formant difference
 * becomes a tone tilt.
 */
export function pitchFormantStage(pitch: number, formant: number, rubberband: boolean): string[] {
  if (Math.abs(pitch) < 1e-6 && Math.abs(formant) < 1e-6) return []
  if (rubberband) {
    if (Math.abs(formant) < 1e-6) return [`rubberband=pitch=${Math.pow(2, pitch / 12).toFixed(6)}:formant=preserved`]
    // Resampling moves pitch and formants together by f; rubberband then moves
    // the pitch (only) to where it should be and restores the duration.
    const f = Math.pow(2, formant / 12)
    const p = Math.pow(2, pitch / 12) / f
    return [`asetrate=${Math.round(RATE * f)}`, `aresample=${RATE}`, `rubberband=tempo=${(1 / f).toFixed(6)}:pitch=${p.toFixed(6)}:formant=preserved`]
  }
  const out: string[] = []
  if (Math.abs(pitch) > 1e-6) {
    const r = Math.pow(2, pitch / 12)
    out.push(`asetrate=${Math.round(RATE * r)}`, `aresample=${RATE}`, ...atempo(1 / r))
  }
  const tilt = formant - pitch
  if (Math.abs(tilt) > 0.25) {
    const g = Math.max(-9, Math.min(9, tilt * 1.2))
    out.push(`treble=g=${g.toFixed(2)}:f=2200`, `bass=g=${(-g * 0.6).toFixed(2)}:f=220`)
  }
  return out
}

/**
 * The FFmpeg filter graph (one input, one output; usable in `-af`) of a voice
 * effect, for 48 kHz stereo input. The output is NOT length-aligned: callers
 * pad/trim it to the source length.
 */
export function voiceChain(v: VoiceEffect, opts: { rubberband: boolean }): string {
  const def = BY_ID.get(v.preset)
  if (!def) return 'anull'
  const pitch = def.pitch + v.pitch
  const formant = (def.formant ?? def.pitch) + v.timbre * VOICE_TIMBRE_SEMITONES
  const wet = [...pitchFormantStage(pitch, formant, opts.rubberband), ...def.fx, 'alimiter=limit=0.95:level=disabled']
  const k = Math.max(0, Math.min(1, v.intensity))
  if (k >= 0.999) return wet.join(',')
  if (k <= 0.001) return 'anull'
  return `asplit=2[vx_dry][vx_in];[vx_in]${wet.join(',')}[vx_wet];[vx_dry][vx_wet]amix=inputs=2:weights='${(1 - k).toFixed(3)} ${k.toFixed(3)}':normalize=0:duration=first`
}
