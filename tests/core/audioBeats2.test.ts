import { describe, expect, it } from 'vitest'
import {
  addClip,
  addManualBeat,
  beatTargetAt,
  clearBeatEdits,
  clipBeats,
  collectSnapPoints,
  createClipForMedia,
  fitMusicToLength,
  mediaBeats,
  planFit,
  removeBeat,
  resolveAudio,
  validateProject,
  migrateProject,
  type AudioClip,
  type Project
} from '@core/index'
import { S, audioMedia, audioTrack, baseProject, videoTrack } from './fixtures'

function music(p: Project, seconds = 180, bpm = 120): AudioClip {
  const m = audioMedia('med_m', seconds)
  const step = 60 / bpm
  const beats = Array.from({ length: Math.floor(seconds / step) }, (_, i) => S(0.25 + step * i))
  m.beats = { bpm, beats, downbeats: beats.map((_, i) => i).filter((i) => i % 4 === 0), version: 1 }
  p.media[m.id] = m
  return addClip(p, createClipForMedia(m, { trackId: audioTrack(p), start: 0 })) as AudioClip
}

describe('manual beats (AU-037)', () => {
  it('adds a beat at the playhead in source time, mapped through trim and speed', () => {
    const p = baseProject()
    const c = music(p, 30)
    c.sourceIn = S(1)
    c.speed = 2
    c.duration = S(5)
    const before = clipBeats(p, c).length
    const src = addManualBeat(p, c.id, S(0.6))
    expect(src).toBe(S(2.2))
    const beats = clipBeats(p, c)
    expect(beats.length).toBe(before + 1)
    const added = beats.find((b) => b.index === -1)!
    expect(added.t).toBe(S(0.6))
    expect(collectSnapPoints(p, {})).toContain(S(0.6))
  })
  it('removes a detected beat and puts it back, refuses duplicates', () => {
    const p = baseProject()
    const c = music(p, 30)
    const b = clipBeats(p, c)[3]
    removeBeat(p, c.id, b.src!)
    expect(clipBeats(p, c).some((x) => x.t === b.t)).toBe(false)
    addManualBeat(p, c.id, b.t)
    expect(clipBeats(p, c).find((x) => x.t === b.t)?.index).toBe(3)
    expect(() => addManualBeat(p, c.id, b.t)).toThrow(/already/)
    expect(() => addManualBeat(p, c.id, S(40))).toThrow()
  })
  it('works on media without detection, removes added beats, clears edits', () => {
    const p = baseProject()
    const c = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(2) })) as AudioClip
    addManualBeat(p, c.id, S(3))
    addManualBeat(p, c.id, S(4))
    expect(clipBeats(p, c).map((b) => b.t)).toEqual([S(3), S(4)])
    removeBeat(p, c.id, S(1))
    expect(clipBeats(p, c).map((b) => b.t)).toEqual([S(4)])
    expect(clearBeatEdits(p, c.id)).toBe(1)
    expect(clipBeats(p, c)).toEqual([])
  })
  it('picks the selected clip, then music under the playhead', () => {
    const p = baseProject()
    const c = music(p, 30)
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    expect(beatTargetAt(p, S(1), [])?.id).toBe(c.id)
    expect(beatTargetAt(p, S(1), [v.id])?.id).toBe(v.id)
    expect(beatTargetAt(p, S(100), [])).toBeNull()
  })
  it('survives save/reload (migration keeps edits, drops malformed ones)', () => {
    const p = baseProject()
    const c = music(p, 30)
    addManualBeat(p, c.id, S(1.1))
    const back = migrateProject(JSON.parse(JSON.stringify(p)))
    expect(mediaBeats(back.media.med_m).some((b) => b.index === -1 && b.src === S(1.1))).toBe(true)
    const bad = JSON.parse(JSON.stringify(p))
    bad.media.med_m.beatEdits = { added: 'x' }
    const fixed = migrateProject(bad)
    expect(fixed.media.med_m.beatEdits).toBeUndefined()
  })
})

describe('fit music to length (AU-052)', () => {
  it('shortens a 3-minute song to 45 s: cuts on downbeats, natural ending kept within a bar', () => {
    const plan = planFit(0, S(180), Array.from({ length: 90 }, (_, i) => S(0.25 + 2 * i)), S(45))
    expect(plan.mode).toBe('shorten')
    const total = plan.pieces.reduce((s, x) => s + x.to - x.from, 0)
    expect(total).toBe(S(45))
    expect(plan.naturalLength - S(45)).toBeLessThan(S(2)) // within one bar of the natural ending
    expect(plan.pieces).toHaveLength(2)
    // The cut points are downbeats.
    expect((plan.pieces[0].to - S(0.25)) % S(2)).toBe(0)
    expect((plan.pieces[1].from - S(0.25)) % S(2)).toBe(0)
  })
  it('lengthens by repeating whole bars', () => {
    const plan = planFit(0, S(30), Array.from({ length: 15 }, (_, i) => S(2 * i)).slice(1), S(70))
    expect(plan.mode).toBe('extend')
    expect(plan.pieces.reduce((s, x) => s + x.to - x.from, 0)).toBe(S(70))
    for (const pc of plan.pieces.slice(1)) expect(pc.from % S(2)).toBe(0)
  })
  it('only trims (with a fade) when less than half a bar must go', () => {
    const plan = planFit(0, S(60), Array.from({ length: 30 }, (_, i) => S(2 * i)), S(59.5))
    expect(plan.mode).toBe('trim')
    expect(plan.pieces).toEqual([{ from: 0, to: S(59.5) }])
  })
  it('rebuilds the clip as parts with crossfades that resolve to audio crossfades', () => {
    const p = baseProject()
    const c = music(p, 180)
    p.media.med_v.duration = S(45)
    addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    const { ids } = fitMusicToLength(p, c.id)
    expect(ids[0]).toBe(c.id)
    expect(ids.length).toBe(2)
    const parts = ids.map((id) => p.clips[id] as AudioClip)
    expect(parts[1].start).toBe(parts[0].start + parts[0].duration)
    expect(parts[1].start + parts[1].duration).toBe(S(45))
    expect(Object.values(p.transitions)).toHaveLength(1)
    expect(validateProject(p), JSON.stringify(validateProject(p))).toEqual([])
    const segs = resolveAudio(p)
    expect(segs.find((s) => s.clipId === ids[0])?.xfadeOut).toBeTruthy()
    expect(segs.find((s) => s.clipId === ids[1])?.xfadeIn).toBeTruthy()
  })
  it('refuses when another clip is in the way or there is no video', () => {
    const p = baseProject()
    const c = music(p, 20)
    expect(() => fitMusicToLength(p, c.id)).toThrow(/video/)
    addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(25) }))
    expect(() => fitMusicToLength(p, c.id, S(40))).toThrow(/in the way/)
  })
})
