import { describe, expect, it } from 'vitest'
import {
  AUDIO_FX_PRESETS,
  DEFAULT_TRACK_HEIGHT,
  addClip,
  clampTrackHeight,
  clipHasFx,
  createClipForMedia,
  distortionCurve,
  fxCutoffAt,
  fxMixAt,
  fxTailUs,
  migrateProject,
  normalizeAudioFx,
  resolveAudio,
  reverbImpulse,
  trackHeight,
  upsertKeyframe,
  type AudioClip
} from '@core/index'
import { recordingPlacement } from '@core/audio/recording'
import { S, audioTrack, baseProject } from './fixtures'

describe('live audio effects (AU-061)', () => {
  it('normalizes effect settings and drops empty chains', () => {
    expect(normalizeAudioFx({})).toBeNull()
    expect(normalizeAudioFx({ filter: { type: 'nope' } })).toBeNull()
    const fx = normalizeAudioFx({ filter: { type: 'lowpass', cutoff: 5, resonance: 99 }, reverb: { decay: 60, mix: 2 } })!
    expect(fx.filter).toEqual({ type: 'lowpass', cutoff: 20, resonance: 12 })
    expect(fx.reverb).toEqual({ decay: 6, mix: 1 })
    expect(fx.mix).toBe(1)
    for (const p of AUDIO_FX_PRESETS) expect(normalizeAudioFx(p.fx)).toBeTruthy()
  })
  it('evaluates keyframed cutoff and mix on clip time', () => {
    const p = baseProject()
    const c = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(1) })) as AudioClip
    c.audio.fx = { filter: { type: 'lowpass', cutoff: 1000, resonance: 0.7 }, echo: { delay: 0.3, feedback: 0.5, mix: 0.5 } }
    expect(clipHasFx(c)).toBe(true)
    expect(fxCutoffAt(c, 0)).toBe(1000)
    upsertKeyframe(c.keyframes, 'audio.fx.filter.cutoff', 0, 20000)
    upsertKeyframe(c.keyframes, 'audio.fx.filter.cutoff', S(1), 400)
    expect(fxCutoffAt(c, 0)).toBe(20000)
    expect(fxCutoffAt(c, S(2))).toBe(400)
    expect(fxMixAt(c, 0)).toBe(1)
    // Echo tail: 0.3 s × repeats to -60 dB at feedback 0.5 (10 repeats).
    expect(fxTailUs(c.audio.fx)).toBe(S(3))
    // Changing an effect changes the resolved clip, so players reschedule.
    expect(resolveAudio(p)[0].clip.audio.fx).toBe(c.audio.fx)
  })
  it('reverb impulse is deterministic and normalized; distortion curve is odd and bounded', () => {
    const a = reverbImpulse(1.5, 48000)
    const b = reverbImpulse(1.5, 48000)
    expect(a).toBe(b)
    expect(a[0].length).toBe(72000)
    let e = 0
    for (const v of a[0]) e += v * v
    expect(e).toBeCloseTo(1, 3)
    expect(a[0][10]).toBe(0) // pre-delay
    const c = distortionCurve(0.7)
    expect(c[0]).toBeCloseTo(-1, 5)
    expect(c[c.length - 1]).toBeCloseTo(1, 5)
    expect(c[512] + c[c.length - 1 - 512]).toBeCloseTo(0, 5)
  })
  it('migration keeps valid effects and drops broken ones', () => {
    const p = baseProject()
    const c = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    c.audio.fx = { reverb: { decay: 2, mix: 0.4 } }
    c.audio.voiceEffect = { preset: 'robot', pitch: 0, timbre: 0, intensity: 1 }
    const raw = JSON.parse(JSON.stringify(p))
    const back = migrateProject(raw)
    expect((back.clips[c.id] as AudioClip).audio.fx?.reverb).toEqual({ decay: 2, mix: 0.4 })
    expect((back.clips[c.id] as AudioClip).audio.voiceEffect?.preset).toBe('robot')
    raw.clips[c.id].audio.voiceEffect = { preset: 'gone' }
    raw.clips[c.id].audio.fx = 'x'
    const fixed = migrateProject(raw)
    expect((fixed.clips[c.id] as AudioClip).audio.voiceEffect).toBeNull()
    expect((fixed.clips[c.id] as AudioClip).audio.fx).toBeNull()
  })
})

describe('track height (AU-043)', () => {
  it('defaults by kind, clamps, and persists through migration', () => {
    const p = baseProject()
    const t = p.tracks.find((x) => x.kind === 'audio')!
    expect(trackHeight(t)).toBe(DEFAULT_TRACK_HEIGHT.audio)
    expect(clampTrackHeight('audio', 104)).toBe(104)
    expect(clampTrackHeight('audio', 52)).toBeUndefined()
    expect(clampTrackHeight('audio', 9999)).toBe(240)
    t.height = 104
    const back = migrateProject(JSON.parse(JSON.stringify(p)))
    expect(trackHeight(back.tracks.find((x) => x.id === t.id)!)).toBe(104)
    const raw = JSON.parse(JSON.stringify(p))
    raw.tracks.find((x: { id: string }) => x.id === t.id).height = 'tall'
    expect(migrateProject(raw).tracks.find((x) => x.id === t.id)!.height).toBeUndefined()
  })
})

describe('voice-over latency compensation (AU-033)', () => {
  it('moves the recording earlier by the latency, trimming the head at 0', () => {
    expect(recordingPlacement(S(2), 40_000, S(10))).toEqual({ start: S(2) - 40_000, sourceIn: 0 })
    expect(recordingPlacement(10_000, 40_000, S(10))).toEqual({ start: 0, sourceIn: 30_000 })
    expect(recordingPlacement(S(1), -5, S(10))).toEqual({ start: S(1) + 5, sourceIn: 0 })
  })
})

describe('copy / paste audio attributes (AU-018)', () => {
  it('pastes EQ, denoise, voice effect, audio effects and their keyframes in one step', async () => {
    const { extractAttributes, pasteAttributes } = await import('@core/timeline/attributes')
    const { eqPreset } = await import('@core/audio/eq')
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    const b = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(40) })) as AudioClip
    a.audio.eq = eqPreset('voice')
    a.audio.denoise = { enabled: true, strength: 0.7 }
    a.audio.voiceEffect = { preset: 'radio', pitch: 1, timbre: 0, intensity: 0.8 }
    a.audio.fx = { filter: { type: 'lowpass', cutoff: 800, resonance: 1 } }
    upsertKeyframe(a.keyframes, 'audio.fx.filter.cutoff', 0, 18000)
    pasteAttributes(p, [b.id], extractAttributes(a), ['audio'])
    expect(b.audio.eq).toEqual(a.audio.eq)
    expect(b.audio.denoise).toEqual({ enabled: true, strength: 0.7 })
    expect(b.audio.voiceEffect).toEqual(a.audio.voiceEffect)
    expect(b.audio.fx).toEqual(a.audio.fx)
    expect(b.keyframes['audio.fx.filter.cutoff']).toHaveLength(1)
  })
})
