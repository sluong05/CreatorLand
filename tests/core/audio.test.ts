import { describe, expect, it } from 'vitest'
import {
  addClip,
  clipGainAt,
  createClipForMedia,
  gainAt,
  resolveAudio,
  upsertKeyframe,
  validateProject,
  type AudioClip,
  type VideoClip
} from '@core/index'
import { createDuckEnvelope, dbToGain, duckDepth, duckGain, mergeRegions } from '@core/audio/ducking'
import { EQ_LAYOUT, activeBands, eqFromGains, eqGains, eqPreset } from '@core/audio/eq'
import { findLoudness, loudnessKey, loudnessSpan, needsLoudness, normalizeGainDb, withLoudness, MAX_LOUDNESS_ENTRIES } from '@core/audio/loudness'
import { findOrCreateVoiceoverTrack, restoreAudio, separateAudio } from '@core/audio/operations'
import { audioTrack, baseProject, S, videoTrack } from './fixtures'

describe('auto-ducking envelope', () => {
  const env = createDuckEnvelope([[S(10), S(12)], [S(12.5), S(14)], [S(20), S(21)]], { amountDb: -12, attack: S(0.25), release: S(0.5) })!
  it('bridges short gaps between voice clips', () => {
    expect(env.regions).toEqual([[S(10), S(14)], [S(20), S(21)]])
    expect(mergeRegions([[5, 6], [0, 1]], 0)).toEqual([[0, 1], [5, 6]])
  })
  it('is fully ducked inside voice, ramps before and after, unducked elsewhere', () => {
    expect(duckGain(env, S(5))).toBe(1)
    expect(duckGain(env, S(11))).toBeCloseTo(dbToGain(-12))
    expect(duckDepth(env, S(10) - S(0.125))).toBeCloseTo(0.5) // halfway through the attack (cosine)
    expect(duckDepth(env, S(14) + S(0.25))).toBeCloseTo(0.5) // halfway through the release
    expect(duckGain(env, S(14.6))).toBe(1)
    // dB-linear ramp: halfway is -6 dB.
    expect(duckGain(env, S(10) - S(0.125))).toBeCloseTo(dbToGain(-6))
  })
  it('returns null without voice', () => {
    expect(createDuckEnvelope([])).toBeNull()
  })
})

describe('loudness normalization', () => {
  it('computes the gain to reach the target, limited by true-peak headroom', () => {
    expect(normalizeGainDb(-14, { lufs: -24, truePeakDb: -12 })).toBeCloseTo(10)
    expect(normalizeGainDb(-14, { lufs: -24, truePeakDb: -4 })).toBeCloseTo(3) // peak ceiling -1 dBTP
    expect(normalizeGainDb(-14, { lufs: -8, truePeakDb: 0 })).toBeCloseTo(-6)
    expect(normalizeGainDb(null, { lufs: -24, truePeakDb: -12 })).toBe(0)
    expect(normalizeGainDb(-14, { lufs: null, truePeakDb: -99 })).toBe(0)
  })
  it('keys measurements by source span and denoise, and bounds the cache', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    a.audio.normalizeLufs = -14
    expect(needsLoudness(p.media.med_a, a)).toBe(true)
    const key = loudnessKey(loudnessSpan(a))
    p.media.med_a.loudness = withLoudness(p.media.med_a, key, { lufs: -30, truePeakDb: -20 })
    expect(findLoudness(p.media.med_a, a)?.lufs).toBe(-30)
    expect(resolveAudio(p)[0].normalizeGain).toBeCloseTo(dbToGain(16))
    a.audio.denoise.enabled = true
    expect(needsLoudness(p.media.med_a, a)).toBe(true) // denoise changes what is measured
    a.audio.denoise.enabled = false
    a.duration = S(5)
    expect(needsLoudness(p.media.med_a, a)).toBe(true) // trim changes the span
    let m = p.media.med_a
    for (let i = 0; i < MAX_LOUDNESS_ENTRIES + 5; i++) m = { ...m, loudness: withLoudness(m, `k${i}`, { lufs: -20, truePeakDb: -3 }) }
    expect(Object.keys(m.loudness!).length).toBe(MAX_LOUDNESS_ENTRIES)
    expect(validateProject(p)).toEqual([])
  })
})

describe('equalizer', () => {
  it('maps presets to the 5-band layout and back', () => {
    const bands = eqPreset('voice')
    expect(bands).toHaveLength(EQ_LAYOUT.length)
    expect(eqGains(bands)).toEqual([-6, -2, 1, 4, 2])
    expect(eqPreset('flat')).toEqual([])
    expect(eqFromGains([99, -99, 0, 0, 0]).map((b) => b.gain)).toEqual([15, -15, 0, 0, 0])
    expect(activeBands(eqFromGains([0, 3, 0, 0, 0]))).toHaveLength(1)
  })
})

describe('resolveAudio with audio tools', () => {
  it('splits gain into clip envelope × track × master, and ducks only marked clips under voice-over', () => {
    const p = baseProject()
    const music = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    music.audio.duckUnderVoice = true
    music.audio.volume = 0.5
    p.tracks.find((t) => t.id === audioTrack(p))!.volume = 0.5
    p.settings.masterVolume = 0.8
    const vo = findOrCreateVoiceoverTrack(p, S(10), S(5))
    expect(vo.voiceover).toBe(true)
    const voice = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: vo.id, start: S(10) }), duration: S(5) }) as AudioClip
    voice.audio.duckUnderVoice = true // ignored on the voice track itself
    const segs = resolveAudio(p)
    const m = segs.find((s) => s.clipId === music.id)!
    const v = segs.find((s) => s.clipId === voice.id)!
    expect(clipGainAt(m, S(5))).toBeCloseTo(0.5)
    expect(gainAt(m, S(5))).toBeCloseTo(0.5 * 0.5 * 0.8)
    expect(clipGainAt(m, S(12))).toBeCloseTo(0.5 * dbToGain(-12))
    expect(clipGainAt(v, S(12))).toBeCloseTo(1)
    // Muting the voice track removes the ducking.
    vo.muted = true
    expect(clipGainAt(resolveAudio(p).find((s) => s.clipId === music.id)!, S(12))).toBeCloseTo(0.5)
    vo.muted = false
    // Volume keyframes still drive the envelope.
    upsertKeyframe(music.keyframes, 'audio.volume', 0, 1)
    upsertKeyframe(music.keyframes, 'audio.volume', S(4), 0)
    expect(clipGainAt(resolveAudio(p).find((s) => s.clipId === music.id)!, S(2))).toBeCloseTo(0.5)
    // EQ and denoise travel with the segment.
    music.audio.eq = eqPreset('bass')
    music.audio.denoise = { enabled: true, strength: 0.7 }
    const m2 = resolveAudio(p).find((s) => s.clipId === music.id)!
    expect(m2.eq.length).toBeGreaterThan(0)
    expect(m2.denoise).toBeCloseTo(0.7)
    expect(validateProject(p)).toEqual([])
  })
})

describe('separate audio', () => {
  it('moves embedded audio to an audio clip with identical timing, settings and audio keyframes', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(2) })) as VideoClip
    v.sourceIn = S(1)
    v.duration = S(4)
    v.speed = 2
    v.reverse = true
    v.audio.volume = 0.3
    v.audio.fadeIn = S(1)
    upsertKeyframe(v.keyframes, 'audio.volume', 0, 1)
    upsertKeyframe(v.keyframes, 'visual.opacity', 0, 1)
    const before = resolveAudio(p).map((s) => ({ start: s.start, duration: s.duration, sourceIn: s.sourceIn, speed: s.speed, reverse: s.reverse, g: clipGainAt(s, S(3)) }))
    const id = separateAudio(p, v.id)
    const a = p.clips[id] as AudioClip
    expect(a.type).toBe('audio')
    expect(a.linkedClipId).toBe(v.id)
    expect(v.audioDetached).toBe(true)
    expect(Object.keys(a.keyframes)).toEqual(['audio.volume'])
    expect(Object.keys(v.keyframes)).toEqual(['visual.opacity'])
    const after = resolveAudio(p).map((s) => ({ start: s.start, duration: s.duration, sourceIn: s.sourceIn, speed: s.speed, reverse: s.reverse, g: clipGainAt(s, S(3)) }))
    expect(after).toEqual(before)
    expect(p.tracks.find((t) => t.id === a.trackId)!.kind).toBe('audio')
    expect(validateProject(p)).toEqual([])
    expect(() => separateAudio(p, v.id)).toThrow(/already/)
    restoreAudio(p, v.id)
    expect(p.clips[id]).toBeUndefined()
    expect(v.audioDetached).toBe(false)
    expect(validateProject(p)).toEqual([])
  })
  it('puts the audio on a new track when existing audio tracks are busy', () => {
    const p = baseProject()
    addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    const n = p.tracks.length
    const id = separateAudio(p, v.id)
    expect(p.tracks.length).toBe(n + 1)
    expect(p.clips[id].trackId).not.toBe(audioTrack(p))
    expect(validateProject(p)).toEqual([])
  })
  it('refuses clips without audio', () => {
    const p = baseProject()
    p.media.med_v.hasAudio = false
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    expect(() => separateAudio(p, v.id)).toThrow()
  })
})
