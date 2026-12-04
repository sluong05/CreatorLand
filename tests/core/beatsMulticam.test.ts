import { describe, expect, it } from 'vitest'
import {
  addBeatMarkers,
  addClip,
  angleCoverage,
  clearBeatMarkers,
  clipBeats,
  collectSnapPoints,
  createClipForMedia,
  createMulticam,
  createEditorStore,
  cutToBeats,
  mergeSameAngle,
  multicamTimeAt,
  presetCurve,
  programClips,
  resolveAudio,
  resolveFrame,
  sourceTimeAt,
  setClipAngle,
  setSpeedCurve,
  switchAngleAt,
  validateProject,
  type AudioClip,
  type Project,
  type VideoClip
} from '@core/index'
import { S, audioMedia, audioTrack, baseProject, videoMedia, videoTrack } from './fixtures'

function withBeats(p: Project) {
  // 120 BPM: a beat every 0.5 s, downbeat every 4th.
  const beats = Array.from({ length: 60 }, (_, i) => S(0.5 * i))
  p.media.med_a.beats = { bpm: 120, beats, downbeats: beats.map((_, i) => i).filter((i) => i % 4 === 0), version: 1 }
  return addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 })) as AudioClip
}

describe('beat sync', () => {
  it('maps beats through trim and speed', () => {
    const p = baseProject()
    const music = withBeats(p)
    music.sourceIn = S(1.25)
    music.speed = 2
    music.duration = S(5)
    const beats = clipBeats(p, music)
    // Source 1.5 s → timeline 0.125 s; then every 0.25 s.
    expect(beats[0].t).toBe(S(0.125))
    expect(beats[1].t - beats[0].t).toBe(S(0.25))
  })
  it('maps beats through a speed ramp exactly where they play', () => {
    const p = baseProject()
    const music = withBeats(p)
    music.duration = S(10)
    setSpeedCurve(p, music.id, presetCurve('hero').points)
    const m = p.clips[music.id] as AudioClip
    for (const b of clipBeats(p, m).slice(0, 10)) {
      // sourceTimeAt at the beat's timeline time returns the beat's source time.
      expect(Math.abs(Math.round((b.index * 0.5) * 1e6) - Math.round(sourceTimeAt(m, b.t, p.media.med_a)))).toBeLessThan(2000)
    }
  })
  it('adds and clears beat markers; beats become snap points', () => {
    const p = baseProject()
    const music = withBeats(p)
    music.duration = S(4)
    expect(addBeatMarkers(p, music.id)).toBe(8)
    expect(addBeatMarkers(p, music.id)).toBe(0) // no duplicates
    expect(clearBeatMarkers(p)).toBe(8)
    expect(addBeatMarkers(p, music.id, { downbeatsOnly: true })).toBe(2)
    expect(collectSnapPoints(p, { includeMarkers: false })).toContain(S(1.5))
    expect(collectSnapPoints(p, { includeMarkers: false, includeBeats: false })).not.toContain(S(1.5))
  })
  it('cuts clips to the beat', () => {
    const p = baseProject()
    const music = withBeats(p)
    const vt = videoTrack(p)
    const ids = [0, 1, 2].map((i) => addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: vt, start: S(0.3 + i * 3) }), duration: S(3) }).id)
    cutToBeats(p, ids, music.id, { beatsPerClip: 2 })
    expect(validateProject(p)).toEqual([])
    const cs = ids.map((id) => p.clips[id])
    expect(cs.map((c) => c.start)).toEqual([S(0.5), S(1.5), S(2.5)])
    expect(cs.every((c) => c.duration === S(1))).toBe(true)
    // In-points are kept.
    expect((cs[0] as VideoClip).sourceIn).toBe(0)
  })
  it('cut to beat refuses to overwrite other clips', () => {
    const p = baseProject()
    const music = withBeats(p)
    const vt = videoTrack(p)
    const a = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: vt, start: 0 }), duration: S(0.4) })
    const blocker = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: vt, start: S(0.6) }), duration: S(1) })
    expect(() => cutToBeats(p, [a.id], music.id, { beatsPerClip: 2 })).toThrow(/in the way/)
    void blocker
  })
})

describe('multi-camera', () => {
  function project() {
    const p = baseProject()
    // Three angles: cam1 10 s, cam2 starts 2 s later (its 0 = cam1's 2 s), cam3 started 1 s earlier.
    p.media.cam1 = videoMedia('cam1', 10)
    p.media.cam2 = videoMedia('cam2', 10)
    p.media.cam3 = videoMedia('cam3', 6)
    const g = createMulticam(p, [
      { mediaId: 'cam1', syncSec: 0 },
      { mediaId: 'cam2', syncSec: 2 },
      { mediaId: 'cam3', syncSec: -1 }
    ], { at: S(1) })
    return { p, g }
  }
  it('creates a synced group with a program track and continuous audio', () => {
    const { p, g } = project()
    expect(validateProject(p)).toEqual([])
    const grp = p.multicams![g]
    // Multicam 0 = cam3's start (reference −1 s). cam1 starts at m = 1 s, cam2 at 3 s.
    expect(angleCoverage(p, grp, 0)).toEqual([S(1), S(11)])
    expect(angleCoverage(p, grp, 1)).toEqual([S(3), S(13)])
    expect(angleCoverage(p, grp, 2)).toEqual([0, S(6)])
    expect(grp.duration).toBe(S(13))
    const prog = programClips(p, g)
    // m 0-1: only cam3 → cam3 fills, then cam1 (start angle) 1-11, then cam2 11-13.
    expect(prog.map((c) => c.multicam!.angle)).toEqual([2, 0, 1])
    expect(prog.map((c) => c.start)).toEqual([S(1), S(2), S(12)])
    expect(prog.every((c) => c.audio.muted)).toBe(true)
    const aud = resolveAudio(p)
    expect(aud).toHaveLength(1)
    expect(aud[0].mediaId).toBe('cam1')
    expect(aud[0].start).toBe(S(2))
    expect(aud[0].sourceIn).toBe(0)
  })
  it('switching angles keeps the same moment on screen', () => {
    const { p, g } = project()
    const grp = p.multicams![g]
    const t = S(5) // multicam time 4 s
    const id = switchAngleAt(p, g, t, 1)
    expect(validateProject(p)).toEqual([])
    const c = p.clips[id] as VideoClip
    expect(c.start).toBe(t)
    expect(c.mediaId).toBe('cam2')
    expect(multicamTimeAt(grp, c, t)).toBe(S(4))
    // cam2 shows source 1 s at multicam 4 s (cam2 starts at m = 3 s).
    expect(resolveFrame(p, t).layers.find((l) => l.clipId === id)!.sourceTime).toBe(S(1))
    // Switching back and merging restores one clip of cam1 over that span.
    switchAngleAt(p, g, S(5), 0)
    expect(mergeSameAngle(p, g)).toBeGreaterThan(0)
    expect(programClips(p, g).map((x) => x.multicam!.angle)).toEqual([2, 0, 1])
  })
  it('refuses angles without footage and truncates partial coverage', () => {
    const { p, g } = project()
    // At multicam 2 s cam2 has no footage yet.
    expect(() => switchAngleAt(p, g, S(3), 1)).toThrow(/no footage/)
    // Switching to cam3 at m=4 s: cam3 ends at m=6 s, so the rest stays on cam1.
    const id = switchAngleAt(p, g, S(5), 2)
    expect(p.clips[id].duration).toBe(S(2))
    expect(validateProject(p)).toEqual([])
    const after = programClips(p, g).find((c) => c.start === S(7))!
    expect(after.multicam!.angle).toBe(0)
    expect(() => setClipAngle(p, programClips(p, g)[0].id, 1)).toThrow(/footage/)
  })
  it('is undoable through the store', () => {
    const p = baseProject()
    p.media.cam1 = videoMedia('cam1', 5)
    p.media.cam2 = videoMedia('cam2', 5)
    const store = createEditorStore(p)
    const r = store.getState().apply('Create multicam', (d) => createMulticam(d, [{ mediaId: 'cam1', syncSec: 0 }, { mediaId: 'cam2', syncSec: 0.5 }]))
    expect(r.ok).toBe(true)
    store.getState().undo()
    expect(store.getState().project.multicams ?? {}).toEqual({})
    void audioMedia
  })
})
