import { describe, expect, it } from 'vitest'
import { addClip, clipGainAt, createClipForMedia, resolveAudio, validateProject, type AudioClip, type VideoClip } from '@core/index'
import { dbToGain } from '@core/audio/ducking'
import { cleanUpSpeech, CLEANUP_DENOISE, CLEANUP_ENHANCE } from '@core/audio/cleanup'
import { DEFAULT_NORMALIZE_TARGET, loudnessKey, loudnessSpan } from '@core/audio/loudness'
import { clipSpeechSpans, detectSpeechRegions, needsSpeech, SPEECH_FRAME_US, SPEECH_VERSION, SpeechMeter } from '@core/audio/speech'
import { audioTrack, baseProject, S, videoTrack } from './fixtures'

const SR = 48000

describe('speech detection', () => {
  it('turns speech-band levels into padded spans, bridging short pauses and dropping blips', () => {
    const levels = new Array(300).fill(-70) // 6 s of room tone
    for (let i = 50; i < 100; i++) levels[i] = -25 // 1.0–2.0 s speech
    for (let i = 105; i < 120; i++) levels[i] = -25 // 0.1 s pause, then more speech to 2.4 s
    for (let i = 200; i < 202; i++) levels[i] = -20 // 40 ms click
    for (let i = 250; i < 275; i++) levels[i] = -30 // 5.0–5.5 s speech
    const r = detectSpeechRegions(levels)
    expect(r).toEqual([S(1) - 100_000, S(2.4) + 150_000, S(5) - 100_000, S(5.5) + 150_000])
  })
  it('finds nothing in steady sound or silence', () => {
    expect(detectSpeechRegions(new Array(200).fill(-40))).toEqual([])
    expect(detectSpeechRegions(new Array(200).fill(-120))).toEqual([])
  })
  it('meters the speech band, not rumble', () => {
    const meter = new SpeechMeter(SR)
    const n = SR // 1 s
    const tone = (f: number) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * f * i) / SR))
    meter.push(tone(1000).subarray(0, 1000)) // odd chunk sizes carry filter state
    meter.push(tone(1000).subarray(1000))
    const speech = meter.levels.slice(5, 45)
    const m2 = new SpeechMeter(SR)
    m2.push(tone(40))
    const rumble = m2.levels.slice(5, 45)
    expect(meter.levels.length).toBe(Math.floor(n / ((SR * SPEECH_FRAME_US) / 1e6)))
    expect(Math.min(...speech)).toBeGreaterThan(-10)
    expect(Math.max(...rumble)).toBeLessThan(Math.min(...speech) - 25)
  })
})

describe('speech spans on the timeline', () => {
  const setup = () => {
    const p = baseProject()
    p.media.med_a.speech = { regions: [S(2), S(3), S(10), S(12)], version: SPEECH_VERSION }
    const c = addClip(p, { ...(createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(5) }) as AudioClip), sourceIn: S(1), duration: S(10) }) as AudioClip
    return { p, c }
  }
  it('maps source spans through trim, speed and reverse', () => {
    const { p, c } = setup()
    expect(clipSpeechSpans(c, p.media.med_a)).toEqual([[S(6), S(7)], [S(14), S(15)]]) // second span cut at the clip end
    c.speed = 2
    c.duration = S(5) // source 1..11 s
    expect(clipSpeechSpans(c, p.media.med_a)).toEqual([[S(5.5), S(6)], [S(9.5), S(10)]])
    c.reverse = true // local = (11 - src) / 2
    expect(clipSpeechSpans(c, p.media.med_a)).toEqual([[S(5), S(5.5)], [S(9), S(9.5)]])
  })
  it('is null until analysed (whole clip counts), and old versions are re-analysed', () => {
    const { p, c } = setup()
    c.audio.speech = true
    p.media.med_a.speech = { regions: [], version: SPEECH_VERSION - 1 }
    expect(clipSpeechSpans(c, p.media.med_a)).toBeNull()
    expect(needsSpeech(p.media.med_a, c)).toBe(true)
    c.audio.speech = false
    expect(needsSpeech(p.media.med_a, c)).toBe(false)
  })
})

describe('speech-driven ducking', () => {
  it('ducks music only where a speech clip has speech, on any track, and never the speech itself', () => {
    const p = baseProject()
    const music = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    music.audio.duckUnderVoice = true
    // Camera clip with dialogue on the video track.
    p.media.med_v.speech = { regions: [S(1), S(2), S(6), S(7)], version: SPEECH_VERSION }
    const cam = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    const gain = (t: number, id = music.id) => clipGainAt(resolveAudio(p).find((s) => s.clipId === id)!, t)
    expect(gain(S(1.5))).toBe(1) // not marked as speech yet
    cam.audio.speech = true
    cam.audio.duckUnderVoice = true // ignored: speech is never ducked
    expect(gain(S(1.5))).toBeCloseTo(dbToGain(-12))
    expect(gain(S(6.5))).toBeCloseTo(dbToGain(-12))
    expect(gain(S(4))).toBe(1) // music back up in the pause
    expect(gain(S(1.5), cam.id)).toBe(1)
    // Without an analysis the whole clip is voice (same as a voice-over track).
    delete p.media.med_v.speech
    expect(gain(S(4))).toBeCloseTo(dbToGain(-12))
    // Muted speech does not duck.
    p.media.med_v.speech = { regions: [S(1), S(2)], version: SPEECH_VERSION }
    cam.audio.muted = true
    expect(gain(S(1.5))).toBe(1)
  })
  it('carries voice enhance on the segment and into the loudness key', () => {
    const p = baseProject()
    const c = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    const plainKey = loudnessKey(loudnessSpan(c))
    expect(plainKey).toMatch(/^\d+:\d+:-$/) // unchanged format for existing projects
    c.audio.voiceEnhance = { enabled: true, amount: 0.6 }
    expect(resolveAudio(p)[0].enhance).toBe(0.6)
    expect(loudnessKey(loudnessSpan(c))).toBe(`${plainKey}:ve0.6`)
    c.audio.voiceEnhance.enabled = false
    expect(resolveAudio(p)[0].enhance).toBeNull()
  })
})

describe('one-click cleanup', () => {
  it('turns on denoise, voice enhance, loudness and speech, and ducks overlapping audio clips', () => {
    const p = baseProject()
    const cam = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(8) }) as VideoClip
    const music = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(2) }), duration: S(10) }) as AudioClip
    const later = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(20) }), duration: S(5) }) as AudioClip
    const r = cleanUpSpeech(p, [cam.id])
    expect(r).toEqual({ cleaned: 1, ducked: 1 })
    expect(cam.audio.denoise).toEqual({ enabled: true, strength: CLEANUP_DENOISE })
    expect(cam.audio.voiceEnhance).toEqual({ enabled: true, amount: CLEANUP_ENHANCE })
    expect(cam.audio.normalizeLufs).toBe(DEFAULT_NORMALIZE_TARGET)
    expect(cam.audio.speech).toBe(true)
    expect(music.audio.duckUnderVoice).toBe(true)
    expect(later.audio.duckUnderVoice).toBe(false) // doesn't play with the speech
    expect(validateProject(p)).toEqual([])
    // Keeps the user's own settings when they're already on.
    cam.audio.denoise.strength = 0.9
    cam.audio.normalizeLufs = -23
    expect(cleanUpSpeech(p, [cam.id]).ducked).toBe(0)
    expect(cam.audio.denoise.strength).toBe(0.9)
    expect(cam.audio.normalizeLufs).toBe(-23)
  })
  it('refuses clips without sound and locked tracks', () => {
    const p = baseProject()
    const img = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 }))
    expect(() => cleanUpSpeech(p, [img.id])).toThrow(/sound/)
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    p.tracks.find((t) => t.id === audioTrack(p))!.locked = true
    expect(() => cleanUpSpeech(p, [a.id])).toThrow(/locked/)
  })
})
