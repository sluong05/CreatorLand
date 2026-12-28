import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  clipEnd,
  createClipForMedia,
  cutTrackFor,
  musicClipFor,
  setTransition,
  snapCutsToBeats,
  validateProject,
  type AudioClip,
  type Clip,
  type Project
} from '@core/index'
import { S, audioMedia, audioTrack, baseProject, videoMedia, videoTrack } from './fixtures'

/** 120 BPM music from 0: beats at 0.25, 0.75, 1.25 … s, bars every 4th. */
function music(p: Project, seconds = 60): AudioClip {
  const m = audioMedia('med_m', seconds)
  const beats = Array.from({ length: Math.floor(seconds / 0.5) }, (_, i) => S(0.25 + 0.5 * i))
  m.beats = { bpm: 120, beats, downbeats: beats.map((_, i) => i).filter((i) => i % 4 === 0), version: 1 }
  p.media[m.id] = m
  return addClip(p, createClipForMedia(m, { trackId: audioTrack(p), start: 0 })) as AudioClip
}

/** Back-to-back video clips of the given lengths (s), each from its own 20 s file starting 5 s in. */
function edit(p: Project, lengths: number[]): Clip[] {
  let t = 0
  return lengths.map((len, i) => {
    const m = videoMedia(`med_v${i}`, 20)
    p.media[m.id] = m
    const c = addClip(p, createClipForMedia(m, { trackId: videoTrack(p), start: t }))
    c.duration = S(len)
    if (c.type === 'video') c.sourceIn = S(5)
    t += S(len)
    return c
  })
}

const cuts = (p: Project, ids: string[]) => ids.slice(0, -1).map((id) => clipEnd(p.clips[id]))

describe('snap cuts to the beat', () => {
  it('moves every cut to its nearest beat with rolling edits, keeping the edit', () => {
    const p = baseProject()
    const m = music(p)
    const clips = edit(p, [1.1, 2.0, 0.9, 1.6]) // cuts at 1.1, 3.1, 4.0, (end 5.6)
    const ids = clips.map((c) => c.id)
    const r = snapCutsToBeats(p, videoTrack(p), m.id)
    expect(r).toMatchObject({ cuts: 3, moved: 3, skipped: 0 })
    expect(cuts(p, ids)).toEqual([S(1.25), S(3.25), S(3.75)])
    // Back to back, the edit still starts at 0 and ends where it did.
    expect(p.clips[ids[0]].start).toBe(0)
    for (let i = 1; i < ids.length; i++) expect(p.clips[ids[i]].start).toBe(clipEnd(p.clips[ids[i - 1]]))
    expect(clipEnd(p.clips[ids[3]])).toBe(S(5.6))
    // Rolling: the clip after a cut keeps showing the same moments (in-point moved with the cut).
    expect((p.clips[ids[1]] as { sourceIn: number }).sourceIn).toBe(S(5.15))
    expect((p.clips[ids[2]] as { sourceIn: number }).sourceIn).toBe(S(5.15))
    expect((p.clips[ids[3]] as { sourceIn: number }).sourceIn).toBe(S(4.75))
    expect(validateProject(p)).toEqual([])
  })

  it('counts cuts already on a beat, leaves gaps alone, and is idempotent', () => {
    const p = baseProject()
    const m = music(p)
    const [a, b, c] = edit(p, [1.25, 1.3, 2])
    c.start += S(1) // a gap before c: not a cut
    const r = snapCutsToBeats(p, videoTrack(p), m.id)
    expect(r).toMatchObject({ cuts: 1, already: 1, moved: 0 })
    expect(clipEnd(p.clips[a.id])).toBe(S(1.25))
    expect(p.clips[c.id].start).toBe(S(3.55))
    const again = snapCutsToBeats(p, videoTrack(p), m.id)
    expect(again.moved).toBe(0)
    expect(clipEnd(p.clips[b.id])).toBe(S(2.55))
  })

  it('uses the next beat in reach when footage runs out, and skips when none is in reach', () => {
    const p = baseProject()
    const m = music(p)
    const [a, b] = edit(p, [1.1, 2])
    // b starts at the first frame of its file: it can't start earlier, so 1.1 -> 1.25 (later) is the only option anyway.
    ;(b as { sourceIn: number }).sourceIn = 0
    // a has only 0.05 s of footage after its out-point: can't reach 1.25.
    ;(a as { sourceIn: number }).sourceIn = S(20 - 1.15)
    const r = snapCutsToBeats(p, videoTrack(p), m.id)
    expect(r).toMatchObject({ cuts: 1, moved: 0, skipped: 1 })
    expect(clipEnd(p.clips[a.id])).toBe(S(1.1))
    // With room on a but none before b's first frame, a cut at 1.0 goes to 1.25, not the nearer 0.75.
    const q = baseProject()
    const mq = music(q)
    const [qa, qb] = edit(q, [1.0, 2])
    ;(qb as { sourceIn: number }).sourceIn = 0
    expect(snapCutsToBeats(q, videoTrack(q), mq.id).moved).toBe(1)
    expect(clipEnd(q.clips[qa.id])).toBe(S(1.25))
    expect(q.clips[qb.id].start).toBe(S(1.25))
  })

  it('keeps transitions on their cut and clamps them to the new clip lengths', () => {
    const p = baseProject()
    const m = music(p)
    const [a, b] = edit(p, [1.1, 2])
    const id = setTransition(p, a.id, b.id, 'cross-dissolve', S(0.5))
    snapCutsToBeats(p, videoTrack(p), m.id)
    expect(p.transitions[id]).toMatchObject({ fromClipId: a.id, toClipId: b.id, duration: S(0.5) })
  })

  it('rolls separated audio that was cut with its video', () => {
    const p = baseProject()
    const m = music(p)
    const [a, b] = edit(p, [1.1, 2])
    const aud = addTrack(p, 'audio', undefined, 'Dialogue').id
    p.media.med_snd = audioMedia('med_snd', 20)
    const linked = (v: Clip, start: number) => {
      const l = addClip(p, createClipForMedia(p.media.med_snd, { trackId: aud, start })) as AudioClip
      Object.assign(l, { linkedClipId: v.id, duration: v.duration, sourceIn: (v as { sourceIn: number }).sourceIn })
      return l
    }
    const la = linked(a, 0)
    const lb = linked(b, S(1.1))
    snapCutsToBeats(p, videoTrack(p), m.id)
    expect(clipEnd(p.clips[a.id])).toBe(S(1.25))
    expect(clipEnd(p.clips[la.id])).toBe(S(1.25))
    expect(p.clips[lb.id].start).toBe(S(1.25))
    expect((p.clips[lb.id] as AudioClip).sourceIn).toBe((p.clips[b.id] as { sourceIn: number }).sourceIn)
  })

  it('bars only and half density pick coarser grids', () => {
    const p = baseProject()
    const m = music(p)
    const [a] = edit(p, [1.6, 2])
    snapCutsToBeats(p, videoTrack(p), m.id, { downbeatsOnly: true }) // bars at 0.25, 2.25: 1.6 is 0.65 from 2.25, 1.35 from 0.25
    expect(clipEnd(p.clips[a.id])).toBe(S(2.25))
    expect(() => snapCutsToBeats(p, videoTrack(p), 'nope')).toThrow()
  })

  it('throws without beats or on a locked track, and finds the music and the track', () => {
    const p = baseProject()
    const clips = edit(p, [1.1, 2])
    const plain = addClip(p, createClipForMedia(p.media.med_a ?? (p.media.med_a = audioMedia()), { trackId: addTrack(p, 'audio').id, start: 0 }))
    expect(() => snapCutsToBeats(p, videoTrack(p), plain.id)).toThrow(/beats/i)
    const m = music(p)
    expect(musicClipFor(p, videoTrack(p))?.id).toBe(m.id)
    expect(cutTrackFor(p)).toBe(videoTrack(p))
    expect(cutTrackFor(p, [clips[0].id])).toBe(videoTrack(p))
    p.tracks.find((t) => t.id === videoTrack(p))!.locked = true
    expect(() => snapCutsToBeats(p, videoTrack(p), m.id)).toThrow(/locked/)
  })
})
