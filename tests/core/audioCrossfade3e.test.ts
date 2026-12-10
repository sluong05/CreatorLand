import { describe, expect, it } from 'vitest'
import { addClip, clipGainAt, createClipForMedia, resolveAudio, validateProject, type AudioClip } from '@core/index'
import { audioCuts, crossfadeSelection, crossfadeTargets, isAudioCrossfade, setAudioCrossfade } from '@core/audio/crossfade'
import { updateTransition } from '@core/timeline/transitions'
import { audioMedia, audioTrack, baseProject, S, videoTrack } from './fixtures'

function twoAudio() {
  const p = baseProject()
  p.media.med_b = { ...audioMedia('med_b', 30) }
  const tr = audioTrack(p)
  // a plays source 0..5 (handle after), b plays source 5..10 (handle before).
  const a = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: tr, start: 0 }), duration: S(5) } as AudioClip) as AudioClip
  const b = addClip(p, { ...createClipForMedia(p.media.med_b, { trackId: tr, start: S(5) }), duration: S(5), sourceIn: S(5) } as AudioClip) as AudioClip
  return { p, a, b, tr }
}

describe('audio crossfades on audio tracks (AU-006)', () => {
  it('finds touching audio cuts and the selection targets', () => {
    const { p, a, b } = twoAudio()
    expect(audioCuts(p)).toEqual([{ fromClipId: a.id, toClipId: b.id, time: S(5) }])
    expect(crossfadeTargets(p, [a.id])).toHaveLength(1)
    expect(crossfadeTargets(p, [a.id, b.id])).toHaveLength(1)
    expect(crossfadeTargets(p, [])).toHaveLength(0)
  })

  it('makes an equal-power crossfade that extends both clips into their handles', () => {
    const { p, a, b } = twoAudio()
    const [id] = crossfadeSelection(p, [a.id], S(1))
    expect(isAudioCrossfade(p, id)).toBe(true)
    expect(validateProject(p)).toEqual([])
    const segs = resolveAudio(p)
    const sa = segs.find((s) => s.clipId === a.id)!
    const sb = segs.find((s) => s.clipId === b.id)!
    expect(sa.xfadeOut).toEqual({ start: S(4.5), end: S(5.5) })
    expect(sb.xfadeIn).toEqual({ start: S(4.5), end: S(5.5) })
    // Mid-window both play at -3 dB (equal power: total power stays 1, no step).
    const ga = clipGainAt(sa, S(5))
    const gb = clipGainAt(sb, S(5))
    expect(ga).toBeCloseTo(Math.SQRT1_2, 3)
    expect(gb).toBeCloseTo(Math.SQRT1_2, 3)
    for (const t of [S(4.6), S(4.9), S(5.2), S(5.4)]) expect(clipGainAt(sa, t) ** 2 + clipGainAt(sb, t) ** 2).toBeCloseTo(1, 3)
  })

  it('updates the length, clamps to the shorter clip, replaces rather than duplicates', () => {
    const { p, a, b } = twoAudio()
    const id = setAudioCrossfade(p, a.id, b.id, S(1))
    expect(setAudioCrossfade(p, a.id, b.id, S(30))).toBe(id)
    expect(p.transitions[id].duration).toBe(S(5))
    expect(Object.keys(p.transitions)).toHaveLength(1)
    expect(updateTransition(p, id, { duration: S(2) })).toBe(S(2))
  })

  it('refuses non-touching clips, video clips, locked tracks and bad lengths', () => {
    const { p, a, b, tr } = twoAudio()
    expect(() => setAudioCrossfade(p, a.id, b.id, 0)).toThrow()
    expect(() => setAudioCrossfade(p, a.id, b.id, Number.NaN)).toThrow()
    p.tracks.find((t) => t.id === tr)!.locked = true
    expect(() => setAudioCrossfade(p, a.id, b.id)).toThrow(/Unlock/)
    p.tracks.find((t) => t.id === tr)!.locked = false
    b.start = S(6)
    expect(() => setAudioCrossfade(p, a.id, b.id)).toThrow(/touch/)
    expect(() => crossfadeSelection(p, [a.id])).toThrow()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    expect(() => setAudioCrossfade(p, v.id, a.id)).toThrow()
  })
})

describe('sync audio to video (AU-060)', () => {
  it('places the audio so camera source = audio source + offset, trims a negative head, mutes the camera on request', async () => {
    const { syncClipToReference } = await import('@core/audio/syncClips')
    const p = baseProject()
    const v = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(3) }), sourceIn: S(1), duration: S(5) } as never)
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(10) })) as AudioClip
    // The recorder started 2.5 s before the camera: audio time = camera time + 2.5 → offset -2.5.
    const r = syncClipToReference(p, v.id, a.id, -2.5, { muteReference: true })
    // At t = 3 s the camera plays source 1 s, so the audio must play source 3.5 s there: start = -0.5 → trimmed.
    expect(r).toMatchObject({ start: 0, sourceIn: S(0.5) })
    expect(a.duration).toBe(S(29.5))
    const camSrcAt = (t: number) => (v as AudioClip).sourceIn + (t - v.start)
    const audSrcAt = (t: number) => a.sourceIn + (t - a.start)
    expect(audSrcAt(S(4)) - camSrcAt(S(4))).toBe(S(2.5))
    expect((p.clips[v.id] as { audio: { muted: boolean } }).audio.muted).toBe(true)
    expect(validateProject(p)).toEqual([])
  })
  it('moves to another audio track when the aligned range is taken, refuses speed changes', async () => {
    const { syncClipToReference } = await import('@core/audio/syncClips')
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(10) }))
    const a = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }), duration: S(5) } as AudioClip) as AudioClip
    addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(8) }), duration: S(10) } as AudioClip)
    const r = syncClipToReference(p, v.id, a.id, 0)
    expect(r.start).toBe(S(10))
    expect(r.trackId).not.toBe(audioTrack(p))
    expect(validateProject(p)).toEqual([])
    a.speed = 2
    expect(() => syncClipToReference(p, v.id, a.id, 0)).toThrow(/normal speed/)
    expect(() => syncClipToReference(p, a.id, v.id, 0)).toThrow()
  })
})

describe('ducking attack / release and per-clip depth (AU-022)', () => {
  async function setup() {
    const { addTrack } = await import('@core/index')
    const p = baseProject()
    const music = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    music.audio.duckUnderVoice = true
    const vo = addTrack(p, 'audio')
    vo.voiceover = true
    p.media.med_b = { ...audioMedia('med_b', 30) }
    addClip(p, { ...createClipForMedia(p.media.med_b, { trackId: vo.id, start: S(5) }), duration: S(5) } as AudioClip)
    const gain = (t: number) => clipGainAt(resolveAudio(p).find((s) => s.clipId === music.id)!, t)
    return { p, music, gain }
  }
  it('a longer release lengthens the ramp back up', async () => {
    const { p, gain } = await setup()
    p.settings.ducking = { amountDb: -12, attack: 250_000, release: 500_000 }
    expect(gain(S(10.6))).toBeCloseTo(1, 5)
    p.settings.ducking = { amountDb: -12, attack: 250_000, release: 1_000_000 }
    expect(gain(S(10.6))).toBeLessThan(0.9)
    expect(gain(S(11.01))).toBeCloseTo(1, 5)
    p.settings.ducking = { amountDb: -12, attack: 1_000_000, release: 500_000 }
    expect(gain(S(4.2))).toBeLessThan(0.9)
  })
  it('a clip depth overrides the project depth; bad settings are sanitized', async () => {
    const { p, music, gain } = await setup()
    expect(gain(S(7))).toBeCloseTo(10 ** (-12 / 20), 4)
    music.audio.duckDb = -24
    expect(gain(S(7))).toBeCloseTo(10 ** (-24 / 20), 4)
    music.audio.duckDb = -400
    expect(gain(S(7))).toBeCloseTo(10 ** (-40 / 20), 4)
    delete music.audio.duckDb
    p.settings.ducking = { amountDb: Number.NaN, attack: -5, release: 1e12 }
    expect(gain(S(7))).toBeCloseTo(10 ** (-12 / 20), 4)
    expect(Number.isFinite(gain(S(20)))).toBe(true)
  })
})

describe('reset audio settings (AU-019)', () => {
  it('whole-audio reset (group) and per-section resets', async () => {
    const { resetAudioSection, audioSectionIsDefault } = await import('@core/audio/operations')
    const { resetGroup } = await import('@core/timeline/groupDefaults')
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    a.audio.denoise = { enabled: true, strength: 0.8 }
    a.audio.voiceEnhance = { enabled: true, amount: 0.6 }
    a.audio.normalizeLufs = -14
    a.audio.pan = 0.5
    a.audio.channels = 'left'
    a.audio.eq = [{ type: 'peaking', frequency: 1000, gain: 6, q: 1 }] as never
    a.audio.volume = 0.5
    expect(audioSectionIsDefault(a, 'enhance')).toBe(false)
    resetAudioSection(p, [a.id], 'enhance')
    expect([a.audio.denoise?.enabled, a.audio.voiceEnhance?.enabled, a.audio.normalizeLufs]).toEqual([false, false, null])
    expect(a.audio.denoise?.strength).toBe(0.8)
    expect(a.audio.pan).toBe(0.5) // other sections untouched
    resetAudioSection(p, [a.id], 'pan')
    expect([a.audio.pan, a.audio.channels]).toEqual([0, 'stereo'])
    resetAudioSection(p, [a.id], 'eq')
    expect(a.audio.eq).toEqual([])
    expect(['pan', 'enhance', 'eq'].every((s) => audioSectionIsDefault(a, s as never))).toBe(true)
    expect(a.audio.volume).toBe(0.5)
    resetGroup(p, [a.id], 'audio')
    expect((p.clips[a.id] as AudioClip).audio.volume).toBe(1)
    expect(() => resetAudioSection(p, ['nope'], 'eq')).toThrow()
  })
})

describe('punch-in recording and auto-stop (AU-034)', () => {
  it('plans pre-roll, stop point and kept span', async () => {
    const { recordPlan } = await import('@core/audio/recording')
    expect(recordPlan('manual', S(3), S(20), null)).toEqual({ playFrom: S(3), stopAt: null, keep: null })
    expect(recordPlan('projectEnd', S(3), S(20), null)).toEqual({ playFrom: S(3), stopAt: S(20), keep: null })
    expect(recordPlan('projectEnd', S(25), S(20), null).stopAt).toBeNull()
    expect(recordPlan('range', S(3), S(20), { in: S(5), out: S(8) })).toEqual({ playFrom: S(3), stopAt: S(8), keep: { in: S(5), out: S(8) } })
    expect(recordPlan('range', S(3), S(20), { in: S(1), out: S(8) }).playFrom).toBe(0)
    expect(recordPlan('range', S(3), S(20), null).stopAt).toBeNull() // no range: manual
  })
  it('keeps only In..Out of a take, compensating latency', async () => {
    const { takePlacement } = await import('@core/audio/recording')
    // Recording started at 3 s (2 s pre-roll before In = 5 s), 6 s long, 50 ms latency.
    expect(takePlacement(S(3), 50_000, S(6), { in: S(5), out: S(8) })).toEqual({ start: S(5), sourceIn: S(2.05), duration: S(3) })
    expect(takePlacement(S(3), 0, S(6), null)).toEqual({ start: S(3), sourceIn: 0, duration: S(6) })
    expect(takePlacement(S(3), 0, S(1), { in: S(5), out: S(8) })).toBeNull()
  })
})

describe('beat modes (AU-038)', () => {
  it('double ≈ 2× normal, half ≈ ½, sensitivity drops weak beats but keeps bars', async () => {
    const { addBeatMarkers, applyBeatMode, clipBeats } = await import('@core/beats/beatOps')
    const { beatStrengths, detectBeats } = await import('@core/audio/beats')
    const p = baseProject()
    const beats = Array.from({ length: 40 }, (_, i) => S(0.5) * i + S(0.25))
    p.media.med_a.beats = { bpm: 120, beats, downbeats: beats.map((_, i) => i).filter((i) => i % 4 === 0), strengths: beats.map((_, i) => (i % 2 ? 0.3 : 1)), version: 2 }
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    const normal = clipBeats(p, a)
    expect(normal).toHaveLength(40)
    expect(applyBeatMode(normal, { density: 'double' }).length).toBe(79)
    expect(applyBeatMode(normal, { density: 'half' }).length).toBe(20)
    expect(applyBeatMode(normal, { density: 'half' }).filter((b) => b.downbeat)).toHaveLength(10)
    expect(applyBeatMode(normal, { sensitivity: 0.5 }).length).toBe(20)
    expect(applyBeatMode(normal, { sensitivity: 0 }).length).toBe(20) // strong beats (1) stay
    expect(addBeatMarkers(p, a.id, { density: 'double' })).toBe(79)
    expect(beatStrengths([1, 2, 10, 4])).toEqual([0.1, 0.2, 1, 0.4])
    // Real detection returns one strength per beat.
    const sr = 22050
    const sig = new Float32Array(sr * 6)
    for (let k = 0; k < 12; k++) for (let j = 0; j < 400; j++) sig[Math.floor(k * 0.5 * sr) + j] = Math.sin(j * 0.3) * (k % 2 ? 0.2 : 1)
    const r = detectBeats(sig, sr)
    expect(r.strengths?.length).toBe(r.beats.length)
  })
})

describe('sound favourites and recents (AU-048, user library from batch 2B)', () => {
  it('a starred sound is listed under Favorites after a save/load round trip; recents list newest first', async () => {
    const { emptyUserLibrary, toggleFavorite, pushRecent, sanitizeUserLibrary, filterByChip } = await import('@core/library/userLibrary')
    const sounds = [{ key: 'whoosh' }, { key: 'pop' }, { key: 'ding' }]
    let lib = toggleFavorite(emptyUserLibrary(), 'sound', 'pop')
    lib = pushRecent(pushRecent(lib, 'sound', 'ding'), 'sound', 'whoosh')
    const reloaded = sanitizeUserLibrary(JSON.parse(JSON.stringify(lib)))
    expect(filterByChip(sounds, (s) => s.key, 'favorites', reloaded, 'sound').map((s) => s.key)).toEqual(['pop'])
    expect(filterByChip(sounds, (s) => s.key, 'recent', reloaded, 'sound').map((s) => s.key)).toEqual(['whoosh', 'ding'])
    // Favourites are per kind: a starred sound is not a starred effect.
    expect(filterByChip(sounds, (s) => s.key, 'favorites', reloaded, 'effect')).toEqual([])
  })
})

describe('findOffset with similar-length recordings (AU-060 fix)', () => {
  it('does not pick an aliased lag of the circular correlation', async () => {
    const { findOffset, SYNC_ENV_RATE } = await import('@core/audio/sync')
    let seed = 5
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    const scene = new Float32Array(20 * SYNC_ENV_RATE)
    for (let k = 0; k < 60; k++) scene[Math.floor(rnd() * scene.length)] = 1 + rnd()
    const cam = scene.slice(2500, 16500) // 14 s
    const rec = scene.slice(0, 18000) // 18 s, started 2.5 s earlier
    const r = findOffset(cam, rec, 900)
    expect(r.offsetSec).toBeCloseTo(-2.5, 3)
    expect(r.confidence).toBeGreaterThan(1.3)
  })
})
