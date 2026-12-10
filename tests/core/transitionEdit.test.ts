import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  applyTransitionToAll,
  clampTransitionDuration,
  createClipForMedia,
  createEditorStore,
  createTextClip,
  cutsOnTrack,
  maxTransitionDuration,
  nearestCut,
  removeTransition,
  resolveFrame,
  setTransition,
  stickerTrackForDrop,
  textTrackForDrop,
  transitionWindow,
  updateTransition,
  validateProject,
  visualClipAt,
  type Project,
  type VideoClip
} from '@core/index'
import { S, baseProject, videoTrack } from './fixtures'

/** `n` touching video clips of `len` µs on the main video track. */
function row(p: Project, n: number, len = S(2), trackId = videoTrack(p)): VideoClip[] {
  const out: VideoClip[] = []
  for (let i = 0; i < n; i++) {
    const c = addClip(p, createClipForMedia(p.media.med_v, { trackId, start: i * len })) as VideoClip
    c.duration = len
    out.push(c)
  }
  return out
}

describe('editing transitions on the timeline', () => {
  it('removes a transition (hard cut again)', () => {
    const p = baseProject()
    const [a, b] = row(p, 2)
    const id = setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    // Inside the window both clips are drawn.
    expect(resolveFrame(p, S(2.2)).layers.length).toBe(2)
    removeTransition(p, id)
    expect(p.transitions[id]).toBeUndefined()
    expect(resolveFrame(p, S(2.2)).layers.length).toBe(1)
    expect(resolveFrame(p, S(1.8)).layers.map((l) => l.clipId)).toEqual([a.id])
    expect(() => removeTransition(p, id)).toThrow(/no longer exists/)
    expect(validateProject(p)).toEqual([])
  })

  it('changes style and duration, clamped by the shorter clip', () => {
    const p = baseProject()
    const [a, b] = row(p, 2)
    b.duration = S(1.2)
    const id = setTransition(p, a.id, b.id, 'cross-dissolve', S(0.5))
    expect(updateTransition(p, id, { duration: S(1.5) })).toBe(S(1.2))
    expect(maxTransitionDuration(p, a.id, b.id)).toBe(S(1.2))
    expect(updateTransition(p, id, { duration: S(0.8), type: 'iris' })).toBe(S(0.8))
    expect(p.transitions[id].type).toBe('iris')
    // Centred on the cut: half before, half after.
    expect(transitionWindow(p.transitions[id], p)).toEqual({ start: S(1.6), end: S(2.4), cut: S(2) })
    // Too short / invalid input.
    expect(updateTransition(p, id, { duration: 10 })).toBe(S(0.1))
    expect(updateTransition(p, id, { duration: Number.NaN })).toBe(S(0.1))
    expect(clampTransitionDuration(p, a.id, b.id, -5)).toBe(S(0.1))
  })

  it('refuses edits on locked tracks and on clips that no longer touch', () => {
    const p = baseProject()
    const [a, b] = row(p, 2)
    const id = setTransition(p, a.id, b.id, 'cross-dissolve', S(0.5))
    p.tracks.find((t) => t.id === a.trackId)!.locked = true
    expect(() => removeTransition(p, id)).toThrow(/Unlock/)
    expect(() => updateTransition(p, id, { duration: S(1) })).toThrow(/Unlock/)
    expect(() => applyTransitionToAll(p, a.trackId, 'iris', S(1))).toThrow(/Unlock/)
  })

  it('applies one transition to every cut of a track', () => {
    const p = baseProject()
    const clips = row(p, 5)
    const main = videoTrack(p)
    // Clips on another track are not cuts of this track.
    const other = addTrack(p, 'video', 0)
    row(p, 2, S(2), other.id)
    expect(cutsOnTrack(p, main).map((c) => c.time)).toEqual([S(2), S(4), S(6), S(8)])
    const old = setTransition(p, clips[1].id, clips[2].id, 'spin', S(0.3))
    const ids = applyTransitionToAll(p, main, 'fade-black', S(3))
    expect(ids).toHaveLength(4)
    expect(ids).toContain(old) // the existing one is replaced, not duplicated
    expect(Object.values(p.transitions).filter((t) => t.trackId === main)).toHaveLength(4)
    for (const id of ids) {
      expect(p.transitions[id].type).toBe('fade-black')
      expect(p.transitions[id].duration).toBe(S(2)) // clamped by the 2 s clips
    }
    expect(Object.values(p.transitions).filter((t) => t.trackId === other.id)).toHaveLength(0)
    const empty = addTrack(p, 'video', 0)
    expect(() => applyTransitionToAll(p, empty.id, 'iris', S(1))).toThrow(/no cuts/)
    expect(validateProject(p)).toEqual([])
  })

  it('apply-to-all is one undo step in the store', () => {
    const p = baseProject()
    row(p, 5)
    const store = createEditorStore(p)
    const s = store.getState
    const r = s().apply('Dissolve on all cuts', (d) => applyTransitionToAll(d, videoTrack(d), 'cross-dissolve', S(0.5)))
    expect(r.ok).toBe(true)
    expect(Object.keys(s().project.transitions)).toHaveLength(4)
    expect(s().undo()).toBe('Dissolve on all cuts')
    expect(Object.keys(s().project.transitions)).toHaveLength(0)
  })

  it('finds the cut nearest a drop point', () => {
    const p = baseProject()
    const [a, b, c] = row(p, 3)
    expect(nearestCut(p, S(3.9), S(0.5))).toMatchObject({ fromClipId: b.id, toClipId: c.id, time: S(4) })
    expect(nearestCut(p, S(2.3), S(0.5))).toMatchObject({ fromClipId: a.id, toClipId: b.id })
    expect(nearestCut(p, S(3), S(0.5))).toBeNull()
    expect(nearestCut(p, S(2), S(0.5), 'other-track')).toBeNull()
    p.tracks.find((t) => t.id === a.trackId)!.locked = true
    expect(nearestCut(p, S(2), S(0.5))).toBeNull()
  })
})

describe('transition selection in the store', () => {
  it('selects a transition exclusively and drops it when it goes away', () => {
    const p = baseProject()
    const [a, b] = row(p, 2)
    const store = createEditorStore(p)
    const s = store.getState
    const r = s().apply('Dissolve', (d) => setTransition(d, a.id, b.id, 'cross-dissolve', S(1)))
    if (!r.ok) throw new Error(r.error)
    s().select([a.id])
    s().selectTransition(r.value)
    expect(s().selection.clipIds).toEqual([])
    expect(s().selection.transitionId).toBe(r.value)
    s().select([b.id])
    expect(s().selection.transitionId).toBeNull()
    s().selectTransition('nope')
    expect(s().selection.transitionId).toBeNull()
    s().selectTransition(r.value)
    // Removing it (one undo step) clears the selection; undo brings the transition back.
    s().apply('Remove Dissolve', (d) => removeTransition(d, r.value))
    expect(s().selection.transitionId).toBeNull()
    expect(s().undo()).toBe('Remove Dissolve')
    expect(s().project.transitions[r.value]).toBeTruthy()
  })
})

describe('library drops', () => {
  it('finds the visual clip under the pointer', () => {
    const p = baseProject()
    const [a, b] = row(p, 2)
    expect(visualClipAt(p, videoTrack(p), S(1))?.id).toBe(a.id)
    expect(visualClipAt(p, videoTrack(p), S(2))?.id).toBe(b.id)
    expect(visualClipAt(p, videoTrack(p), S(5))).toBeNull()
    expect(visualClipAt(p, null, S(1))).toBeNull()
    const audio = p.tracks.find((t) => t.kind === 'audio')!
    addClip(p, createClipForMedia(p.media.med_a, { trackId: audio.id, start: 0 }))
    expect(visualClipAt(p, audio.id, S(1))).toBeNull()
  })

  it('puts a dropped sticker on the dropped-on overlay track when free, never on the main track', () => {
    const p = baseProject()
    row(p, 2)
    const v2 = addTrack(p, 'video', 0)
    expect(stickerTrackForDrop(p, S(5), S(3), v2.id)).toBe(v2.id)
    // Main track: goes to an overlay track instead.
    expect(stickerTrackForDrop(p, S(1), S(3), videoTrack(p))).toBe(v2.id)
    // V2 busy there: a new top track.
    const busy = addClip(p, createClipForMedia(p.media.med_i, { trackId: v2.id, start: S(4) }))
    busy.duration = S(3)
    const n = p.tracks.length
    const t = stickerTrackForDrop(p, S(5), S(3), v2.id)
    expect(t).not.toBe(v2.id)
    expect(p.tracks.length).toBe(n + 1)
  })

  it('puts dropped text on the dropped-on text track when free, else another', () => {
    const p = baseProject()
    const t1 = addTrack(p, 'text', 0)
    const t2 = addTrack(p, 'text', 0)
    expect(textTrackForDrop(p, S(5), S(3), t1.id)).toBe(t1.id)
    addClip(p, createTextClip({ trackId: t1.id, start: S(4) }))
    expect(textTrackForDrop(p, S(5), S(3), t1.id)).toBe(t2.id)
    // Dropped on a video track: a text track is used.
    expect(textTrackForDrop(p, S(20), S(3), videoTrack(p))).toBe(t2.id)
  })
})
