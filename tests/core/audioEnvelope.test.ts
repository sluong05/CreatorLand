import { describe, expect, it } from 'vitest'
import { addClip, clipGainAt, createClipForMedia, resolveAudio, setTransition, upsertKeyframe, validateProject, type AudioClip, type VideoClip } from '@core/index'
import {
  applyChannelMode,
  channelMatrix,
  clipEnvelopeGain,
  clipHasPan,
  clipPanAt,
  crossfadeGain,
  dbToLinePos,
  dbVolume,
  dragLineDb,
  equalPower,
  fadeGain,
  formatDb,
  linePosToDb,
  maxFadeLength,
  panStereo,
  volumeDb
} from '@core/audio/envelope'
import { planAudio } from '@core/playback/audioPlan'
import { migrateProject } from '@core/model/migrations'
import { audioTrack, baseProject, S, videoTrack } from './fixtures'

describe('fades', () => {
  it('is linear and multiplies both fades', () => {
    expect(fadeGain(S(0.5), S(10), S(1), 0)).toBeCloseTo(0.5)
    expect(fadeGain(S(9.5), S(10), 0, S(1))).toBeCloseTo(0.5)
    expect(fadeGain(S(5), S(10), S(1), S(1))).toBe(1)
    expect(fadeGain(S(0.5), S(1), S(1), S(1))).toBeCloseTo(0.25)
    expect(fadeGain(-5, S(10), S(1), 0)).toBe(0)
    expect(maxFadeLength(S(10), S(3))).toBe(S(7))
    expect(maxFadeLength(S(2), S(3))).toBe(0)
  })
  it('clip envelope = volume keys × fades (what the waveform and line show)', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    a.audio.fadeIn = S(2)
    a.audio.volume = 0.5
    expect(clipEnvelopeGain(a, 0)).toBe(0)
    expect(clipEnvelopeGain(a, S(1))).toBeCloseTo(0.25)
    expect(clipEnvelopeGain(a, S(5))).toBeCloseTo(0.5)
    upsertKeyframe(a.keyframes, 'audio.volume', S(4), 1)
    upsertKeyframe(a.keyframes, 'audio.volume', S(6), 0)
    expect(clipEnvelopeGain(a, S(5))).toBeCloseTo(0.5)
    expect(clipEnvelopeGain(a, S(7))).toBe(0)
    expect(clipEnvelopeGain(a, a.duration)).toBe(0)
  })
})

describe('volume line mapping', () => {
  it('maps dB to position and back, with 0 dB at 75 %', () => {
    expect(dbToLinePos(0)).toBeCloseTo(0.75)
    expect(dbToLinePos(-Infinity)).toBe(0)
    expect(dbToLinePos(-48)).toBe(0)
    expect(dbToLinePos(12)).toBe(1)
    expect(dbToLinePos(30)).toBe(1)
    for (const db of [-40, -12, -6, -0.5, 3, 11]) expect(linePosToDb(dbToLinePos(db))).toBeCloseTo(db)
    expect(linePosToDb(0)).toBe(-Infinity)
  })
  it('drags relative to the start position and snaps to unity', () => {
    const start = dbToLinePos(0)
    expect(dragLineDb(start, dbToLinePos(-6) - start)).toBeCloseTo(-6)
    expect(dragLineDb(start, 0.004)).toBe(0) // snap
    expect(dragLineDb(start, -2)).toBe(-Infinity)
    expect(dragLineDb(start, 5)).toBe(12)
    expect(dbVolume(-6)).toBeCloseTo(0.501, 3)
    expect(dbVolume(-Infinity)).toBe(0)
    expect(dbVolume(80)).toBe(50)
    expect(volumeDb(0)).toBe(-Infinity)
    expect(volumeDb(0.5)).toBeCloseTo(-6.02, 2)
    expect(formatDb(-6.02)).toBe('-6.0 dB')
    expect(formatDb(3.46)).toBe('+3.5 dB')
    expect(formatDb(-Infinity)).toBe('-inf dB')
  })
})

describe('equal-power crossfade', () => {
  it('keeps constant power across the ramp', () => {
    for (const u of [0, 0.1, 0.5, 0.9, 1]) expect(equalPower(u, 'in') ** 2 + equalPower(u, 'out') ** 2).toBeCloseTo(1)
    expect(equalPower(0.5, 'in')).toBeCloseTo(Math.SQRT1_2)
    const seg = { xfadeIn: { start: 100, end: 200 }, xfadeOut: { start: 900, end: 1000 } }
    expect(crossfadeGain(seg, 50)).toBe(0)
    expect(crossfadeGain(seg, 150)).toBeCloseTo(Math.SQRT1_2)
    expect(crossfadeGain(seg, 500)).toBe(1)
    expect(crossfadeGain(seg, 950)).toBeCloseTo(Math.SQRT1_2)
    expect(crossfadeGain(seg, 1000)).toBe(0)
  })

  function twoClips(firstSourceIn = S(2)) {
    const p = baseProject()
    const vt = videoTrack(p)
    // 10 s media; clip A uses 2..6 s (4 s of handle after), clip B uses 3..7 s (3 s before).
    const a = addClip(p, createClipForMedia(p.media.med_v, { trackId: vt, start: 0 })) as VideoClip
    a.sourceIn = firstSourceIn
    a.duration = S(4)
    const b = addClip(p, createClipForMedia(p.media.med_v, { trackId: vt, start: S(4) })) as VideoClip
    b.sourceIn = S(3)
    b.duration = S(4)
    return { p, a, b }
  }

  it('extends both clips into their handles under a transition and ramps them', () => {
    const { p, a, b } = twoClips()
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const segs = resolveAudio(p)
    const sa = segs.find((s) => s.clipId === a.id)!
    const sb = segs.find((s) => s.clipId === b.id)!
    expect(sa.start).toBe(0)
    expect(sa.duration).toBe(S(4.5))
    expect(sb.start).toBe(S(3.5))
    expect(sb.sourceIn).toBe(S(2.5))
    expect(sb.duration).toBe(S(4.5))
    expect(sa.xfadeOut).toEqual({ start: S(3.5), end: S(4.5) })
    expect(sb.xfadeIn).toEqual({ start: S(3.5), end: S(4.5) })
    // Both audible mid-transition with equal power, no step at the edges.
    expect(clipGainAt(sa, S(4))).toBeCloseTo(Math.SQRT1_2)
    expect(clipGainAt(sb, S(4))).toBeCloseTo(Math.SQRT1_2)
    expect(clipGainAt(sa, S(3.4))).toBe(1)
    expect(clipGainAt(sb, S(3.4))).toBe(0)
    expect(clipGainAt(sb, S(4.6))).toBe(1)
    // The pieces cover the extension (source continues past A's out point).
    const pieces = planAudio(segs, 0, S(9)).filter((x) => x.clipId === a.id)
    expect(Math.max(...pieces.map((x) => x.timelineEnd))).toBeCloseTo(S(4.5), -1)
    expect(validateProject(p)).toEqual([])
  })

  it('keeps keyframes on clip time while the segment is extended', () => {
    const { p, a, b } = twoClips()
    upsertKeyframe(b.keyframes, 'audio.volume', 0, 0.25)
    upsertKeyframe(b.keyframes, 'audio.volume', S(2), 1)
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const sb = resolveAudio(p).find((s) => s.clipId === b.id)!
    // Before the clip start the first key holds.
    expect(clipGainAt(sb, S(3.75))).toBeCloseTo(0.25 * equalPower(0.25, 'in'))
    expect(clipGainAt(sb, S(5))).toBeCloseTo(0.625)
  })

  it('crossfades over the available handle only, and dips when there is none', () => {
    // A runs to the end of its media: no handle after the cut.
    const { p, a, b } = twoClips(S(6))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    let segs = resolveAudio(p)
    let sa = segs.find((s) => s.clipId === a.id)!
    let sb = segs.find((s) => s.clipId === b.id)!
    expect(sa.duration).toBe(S(4))
    expect(sa.xfadeOut).toEqual({ start: S(3.5), end: S(4) })
    expect(sb.xfadeIn).toEqual({ start: S(3.5), end: S(4) })
    // Neither side has a handle.
    b.sourceIn = 0
    segs = resolveAudio(p)
    sa = segs.find((s) => s.clipId === a.id)!
    sb = segs.find((s) => s.clipId === b.id)!
    expect(sb.start).toBe(S(4))
    expect(sa.xfadeOut).toEqual({ start: S(3.5), end: S(4) })
    expect(sb.xfadeIn).toEqual({ start: S(4), end: S(4.5) })
    expect(clipGainAt(sa, S(3.75))).toBeCloseTo(Math.SQRT1_2)
    expect(clipGainAt(sb, S(4.25))).toBeCloseTo(Math.SQRT1_2)
  })

  it('keeps the outgoing ramp when the incoming clip is muted', () => {
    const { p, a, b } = twoClips()
    b.audio.muted = true
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const segs = resolveAudio(p)
    expect(segs).toHaveLength(1)
    expect(segs[0].xfadeOut).toEqual({ start: S(3.5), end: S(4.5) })
  })

  it('does not extend reversed clips', () => {
    const { p, a, b } = twoClips()
    a.reverse = true
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const sa = resolveAudio(p).find((s) => s.clipId === a.id)!
    expect(sa.duration).toBe(S(4))
    expect(sa.xfadeOut).toEqual({ start: S(3.5), end: S(4) })
  })
})

describe('pan and channel select', () => {
  it('follows StereoPannerNode for stereo input', () => {
    expect(panStereo(0.3, 0.7, 0)).toEqual([0.3, 0.7].map((v) => expect.closeTo(v)) as unknown as [number, number])
    const [l, r] = panStereo(0.5, 0.5, -1)
    expect(l).toBeCloseTo(1)
    expect(r).toBeCloseTo(0) // pan -1 silences R
    const [l2, r2] = panStereo(0.5, 0.5, 1)
    expect(l2).toBeCloseTo(0)
    expect(r2).toBeCloseTo(1)
  })
  it('maps channel modes', () => {
    const L = new Float32Array([1, 1])
    const R = new Float32Array([0, 0])
    expect(Array.from(applyChannelMode([L, R], 'left')[1])).toEqual([1, 1]) // L-tone file: equal L and R
    expect(Array.from(applyChannelMode([L, R], 'right')[0])).toEqual([0, 0])
    expect(Array.from(applyChannelMode([L, R], 'mono')[0])).toEqual([0.5, 0.5])
    const sw = applyChannelMode([L, R], 'swap')
    expect(Array.from(sw[0])).toEqual([0, 0])
    expect(Array.from(sw[1])).toEqual([1, 1])
    expect(applyChannelMode([L, R], 'stereo')[0]).toBe(L)
    expect(applyChannelMode([L], 'mono')).toHaveLength(2)
    expect(channelMatrix(undefined)).toEqual([[1, 0], [0, 1]])
  })
  it('evaluates pan keyframes and defaults to centre', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    expect(a.audio.pan).toBe(0)
    expect(a.audio.channels).toBe('stereo')
    expect(clipHasPan(a)).toBe(false)
    delete a.audio.pan
    expect(clipPanAt(a, 0)).toBe(0)
    a.audio.pan = 0.5
    expect(clipHasPan(a)).toBe(true)
    upsertKeyframe(a.keyframes, 'audio.pan', 0, -1)
    upsertKeyframe(a.keyframes, 'audio.pan', S(2), 1)
    expect(clipPanAt(a, S(1))).toBeCloseTo(0)
    expect(clipPanAt(a, S(99))).toBe(1)
  })
  it('fills pan and channels on older projects', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
    const doc = JSON.parse(JSON.stringify(p))
    delete doc.clips[a.id].audio.pan
    delete doc.clips[a.id].audio.channels
    const m = migrateProject(doc)
    expect((m.clips[a.id] as AudioClip).audio).toMatchObject({ pan: 0, channels: 'stereo' })
  })
})
