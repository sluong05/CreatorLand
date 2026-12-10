import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, createEditorStore, resolveFrame, validateProject, type AudioClip, type Project, type VideoClip } from '@core/index'
import { AUTO_CUT_STYLES, autoCut } from '@core/beats/autoCut'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function setup(): { p: Project; music: AudioClip; clips: VideoClip[] } {
  const p = baseProject()
  // 120 BPM: a beat every 0.5 s, downbeat every 4th.
  const beats = Array.from({ length: 60 }, (_, i) => S(0.5 * i))
  p.media.med_a.beats = { bpm: 120, beats, downbeats: beats.map((_, i) => i).filter((i) => i % 4 === 0), version: 1 }
  const music = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
  const clips: VideoClip[] = []
  const t2 = addTrack(p, 'video')
  for (let i = 0; i < 6; i++) {
    // Scattered over two tracks, in an odd order.
    const c = addClip(p, createClipForMedia(p.media.med_v, { trackId: i % 2 ? t2.id : videoTrack(p), start: S(20 + 3 * i) })) as VideoClip
    c.duration = S(2.5)
    clips.push(c)
  }
  return { p, music, clips }
}

describe('AutoCut (AI-020)', () => {
  it('Energetic: 6 clips cut every 2nd beat with a transition on every cut and downbeat kicks', () => {
    const { p, music, clips } = setup()
    const r = autoCut(p, clips.map((c) => c.id), music.id, 'energetic')
    expect(r.clipIds.length).toBe(6)
    const placed = r.clipIds.map((id) => p.clips[id] as VideoClip)
    placed.forEach((c, i) => {
      expect(c.trackId).toBe(placed[0].trackId)
      expect(c.start).toBe(S(i)) // every 2nd beat = every 1 s at 120 BPM
      expect(c.duration).toBe(S(1))
    })
    expect(r.transitionIds.length).toBe(5)
    for (const id of r.transitionIds) {
      expect(p.transitions[id].type).toBe('flash')
      expect(p.transitions[id].duration).toBe(S(0.25))
    }
    // Downbeats every 2 s: kicks on clips 0, 2, 4 at their start.
    expect(r.pulses).toBe(3)
    const kick = placed[2].keyframes['visual.transform.scaleX']!
    expect(kick.some((k) => k.time === 0 && k.value > 1)).toBe(true)
    expect(placed[1].keyframes['visual.transform.scaleX']).toBeUndefined()
    // Resolves: at 2.0 s the third clip shows, scaled up by the kick.
    const L = resolveFrame(p, S(2.6)).layers.find((l) => l.clipId === placed[2].id)
    expect(L).toBeTruthy()
    expect(validateProject(p)).toEqual([])
  })

  it('is one undo step through the store', () => {
    const { p, music, clips } = setup()
    const store = createEditorStore(p)
    const before = store.getState().history.past.length
    const r = store.getState().apply('AutoCut', (d) => autoCut(d, clips.map((c) => c.id), music.id, 'smooth'))
    expect(r.ok).toBe(true)
    expect(store.getState().history.past.length - before).toBe(1)
    const d = store.getState().project
    expect(Object.values(d.transitions).every((t) => t.type === 'cross-dissolve' && t.easing === 'ease-in-out')).toBe(true)
    store.getState().undo()
    expect(store.getState().project.clips[clips[0].id].start).toBe(S(20))
  })

  it('every style works; errors for missing beats and too few clips', () => {
    for (const s of AUTO_CUT_STYLES) {
      const { p, music, clips } = setup()
      const r = autoCut(p, clips.map((c) => c.id), music.id, s.id)
      const placed = r.clipIds.map((id) => p.clips[id])
      for (let i = 1; i < placed.length; i++) expect(placed[i].start).toBe(placed[i - 1].start + placed[i - 1].duration)
      expect(validateProject(p)).toEqual([])
    }
    const { p, music, clips } = setup()
    expect(() => autoCut(p, [clips[0].id], music.id, 'energetic')).toThrow(/two/)
    delete p.media.med_a.beats
    expect(() => autoCut(p, clips.map((c) => c.id), music.id, 'energetic')).toThrow(/beats/)
    expect(() => autoCut(p, clips.map((c) => c.id), music.id, 'nope')).toThrow()
  })
})
