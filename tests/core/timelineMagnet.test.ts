import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  clearRange,
  closeGap,
  createClipForMedia,
  createEditorStore,
  createTextClip,
  deleteClips,
  gapAt,
  linkedCompanions,
  mainInsertSlot,
  mainTrack,
  migrateProject,
  moveClips,
  pasteClips,
  reorderMainTrack,
  setLinkage,
  setMainMagnet,
  setRangeIn,
  setRangeOut,
  timelineRange,
  trimClipEnd,
  trimClipStart,
  trimTargets,
  trimToPlayhead,
  validateProject,
  type Project
} from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number, trackId = videoTrack(p), duration = S(10)) {
  const c = addClip(p, createClipForMedia(p.media.med_v, { trackId, start }))
  c.duration = duration
  return c
}
const mainStarts = (p: Project) =>
  Object.values(p.clips)
    .filter((c) => c.trackId === mainTrack(p)!.id)
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.id, c.start, c.duration])

describe('delete left / right of the playhead (Q / W)', () => {
  it('Q with ripple trims the start to the playhead and keeps the clip at its start', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10), videoTrack(p), S(4))
    expect(trimToPlayhead(p, [a.id], S(3), 'left', { ripple: true })).toEqual([a.id])
    expect(p.clips[a.id]).toMatchObject({ start: 0, duration: S(7) })
    expect((p.clips[a.id] as { sourceIn: number }).sourceIn).toBe(S(3))
    expect(p.clips[b.id].start).toBe(S(7))
    expect(validateProject(p)).toEqual([])
  })

  it('Q without ripple leaves a gap before the clip', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    trimToPlayhead(p, [a.id], S(3), 'left')
    expect(p.clips[a.id]).toMatchObject({ start: S(3), duration: S(7) })
  })

  it('W trims the end to the playhead and ripples later clips', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const b = addVideo(p, S(10), videoTrack(p), S(4))
    trimToPlayhead(p, [a.id], S(3), 'right', { ripple: true })
    expect(p.clips[a.id]).toMatchObject({ start: 0, duration: S(3) })
    expect(p.clips[b.id].start).toBe(S(3))
  })

  it('ignores clips the playhead is not inside, and picks targets sensibly', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const text = addTrack(p, 'text')
    const t1 = addClip(p, createTextClip({ trackId: text.id, start: S(2) }))
    expect(trimToPlayhead(p, [a.id], S(10), 'left')).toEqual([])
    // Nothing selected: the main track wins over the text above it.
    expect(trimTargets(p, S(3), [])).toEqual([a.id])
    // A selected track is preferred.
    expect(trimTargets(p, S(3), [], text.id)).toEqual([t1.id])
    // A selection that is not under the playhead gives nothing.
    expect(trimTargets(p, S(30), [a.id])).toEqual([])
    expect(trimTargets(p, S(3), [t1.id])).toEqual([t1.id])
  })

  it('is one undo step through the store', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    const st = createEditorStore(p)
    st.getState().apply('Delete left', (d) => trimToPlayhead(d, [a.id], S(3), 'left', { ripple: true }))
    expect(st.getState().project.clips[a.id].duration).toBe(S(7))
    st.getState().undo()
    expect(st.getState().project.clips[a.id].duration).toBe(S(10))
  })
})

describe('timeline In/Out range', () => {
  it('sets, keeps in < out, and clears', () => {
    const p = baseProject()
    addVideo(p, 0)
    expect(timelineRange(p)).toBeNull()
    setRangeIn(p, S(2))
    expect(p.range).toEqual({ in: S(2), out: S(10) })
    setRangeOut(p, S(5))
    expect(p.range).toEqual({ in: S(2), out: S(5) })
    // In after Out: Out moves to the end.
    setRangeIn(p, S(6))
    expect(p.range).toEqual({ in: S(6), out: S(10) })
    // Out before In: In moves to 0.
    setRangeOut(p, S(4))
    expect(p.range).toEqual({ in: 0, out: S(4) })
    expect(() => setRangeOut(p, 0)).toThrow()
    clearRange(p)
    expect(timelineRange(p)).toBeNull()
  })

  it('In past the end of an empty timeline still gives a valid range', () => {
    const p = baseProject()
    setRangeIn(p, S(3))
    expect(p.range!.out).toBeGreaterThan(p.range!.in)
  })

  it('survives save/reopen and drops invalid stored ranges', () => {
    const p = baseProject()
    addVideo(p, 0)
    setRangeIn(p, S(1))
    setRangeOut(p, S(4))
    const reopened = migrateProject(JSON.parse(JSON.stringify(p)))
    expect(reopened.range).toEqual({ in: S(1), out: S(4) })
    expect(reopened.settings.linkage).toBe(true)
    expect(reopened.settings.mainMagnet).toBe(false)
    const bad = migrateProject({ ...JSON.parse(JSON.stringify(p)), range: { in: S(5), out: S(2) } })
    expect(bad.range).toBeNull()
  })
})

describe('gaps', () => {
  it('finds the gap between clips and closes it', () => {
    const p = baseProject()
    const v = videoTrack(p)
    addVideo(p, 0, v, S(2))
    const b = addVideo(p, S(4), v, S(2))
    expect(gapAt(p, v, S(3))).toEqual({ start: S(2), end: S(4) })
    expect(gapAt(p, v, S(1))).toBeNull()
    expect(gapAt(p, v, S(8))).toBeNull() // nothing after it
    closeGap(p, v, S(3))
    expect(p.clips[b.id].start).toBe(S(2))
  })

  it('a leading gap counts', () => {
    const p = baseProject()
    addVideo(p, S(3), videoTrack(p), S(2))
    expect(gapAt(p, videoTrack(p), S(1))).toEqual({ start: 0, end: S(3) })
  })
})

/** Main = [A 0-4][B 4-8][C 8-12], a title over B (starts at 5 s) on a text track above. */
function magnetProject() {
  const p = baseProject()
  const v = videoTrack(p)
  const a = addVideo(p, 0, v, S(4))
  const b = addVideo(p, S(4), v, S(4))
  const c = addVideo(p, S(8), v, S(4))
  const text = addTrack(p, 'text')
  const title = addClip(p, createTextClip({ trackId: text.id, start: S(5) }, {}, S(2)))
  setMainMagnet(p, true)
  return { p, a, b, c, title, text }
}

describe('main-track magnet + linkage', () => {
  it('deleting the 2nd of 3 main clips leaves no gap, and overlays move with their clips', () => {
    const { p, a, b, c, title } = magnetProject()
    const titleOverC = addClip(p, createTextClip({ trackId: title.trackId, start: S(9) }, {}, S(1)))
    const st = createEditorStore(p)
    st.getState().apply('Delete', (d) => deleteClips(d, [b.id]))
    const q = st.getState().project
    expect(mainStarts(q)).toEqual([
      [a.id, 0, S(4)],
      [c.id, S(4), S(4)]
    ])
    expect(q.clips[titleOverC.id].start).toBe(S(5)) // followed C left by 4 s
    expect(q.clips[title.id].start).toBe(S(5)) // B's own title is not moved
    expect(validateProject(q)).toEqual([])
    // One undo step.
    st.getState().undo()
    expect(mainStarts(st.getState().project).map((x) => x[1])).toEqual([0, S(4), S(8)])
  })

  it('dragging clip 3 before clip 1 reorders to 3,1,2 with no gaps and the title follows B', () => {
    const { p, a, b, c, title } = magnetProject()
    expect(mainInsertSlot(p, [c.id], S(0.5))).toEqual({ index: 0, at: 0 })
    const st = createEditorStore(p)
    st.getState().apply('Reorder', (d) => reorderMainTrack(d, [c.id], S(0.5)))
    const q = st.getState().project
    expect(mainStarts(q)).toEqual([
      [c.id, 0, S(4)],
      [a.id, S(4), S(4)],
      [b.id, S(8), S(4)]
    ])
    expect(q.clips[title.id].start).toBe(S(9))
  })

  it('trimming a main clip closes the gap; turning the magnet on packs the track', () => {
    const { p, a, b, c } = magnetProject()
    const st = createEditorStore(p)
    st.getState().apply('Trim', (d) => trimClipEnd(d, a.id, S(2)))
    expect(mainStarts(st.getState().project).map((x) => x[1])).toEqual([0, S(2), S(6)])
    st.getState().apply('Trim', (d) => trimClipStart(d, b.id, S(3)))
    const q = st.getState().project
    expect(q.clips[b.id].start).toBe(S(2))
    expect(q.clips[c.id].start).toBe(S(5))

    const p2 = baseProject()
    const x = addVideo(p2, S(2), videoTrack(p2), S(2))
    const y = addVideo(p2, S(6), videoTrack(p2), S(2))
    const st2 = createEditorStore(p2)
    st2.getState().apply('Magnet on', (d) => setMainMagnet(d, true))
    expect(st2.getState().project.clips[x.id].start).toBe(0)
    expect(st2.getState().project.clips[y.id].start).toBe(S(2))
  })

  it('without the magnet, moving a main clip carries attached clips; linkage off lets them stay', () => {
    const { p, b, title } = magnetProject()
    setMainMagnet(p, false)
    const st = createEditorStore(p)
    st.getState().apply('Delete', (d) => deleteClips(d, [b.id], { ripple: false }))
    // Gap left open (magnet off), title stays.
    expect(st.getState().project.clips[title.id].start).toBe(S(5))
    st.getState().undo()
    const c3 = Object.values(st.getState().project.clips).find((c) => c.trackId === mainTrack(p)!.id && c.start === S(8))!
    st.getState().apply('Move', (d) => moveClips(d, [c3.id], S(2)))
    st.getState().apply('Move', (d) => moveClips(d, [b.id], S(1)))
    expect(st.getState().project.clips[title.id].start).toBe(S(6))
    st.getState().apply('Linkage off', (d) => setLinkage(d, false))
    st.getState().apply('Move', (d) => moveClips(d, [b.id], S(0.5)))
    expect(st.getState().project.clips[title.id].start).toBe(S(6))
  })

  it('separated audio follows its video when the video moves', () => {
    const p = baseProject()
    const v = addVideo(p, 0, videoTrack(p), S(4))
    const audioId = separateAudio(p, v.id)
    const st = createEditorStore(p)
    st.getState().apply('Move', (d) => moveClips(d, [v.id], S(3)))
    expect(st.getState().project.clips[audioId].start).toBe(S(3))
    expect(linkedCompanions(st.getState().project, [v.id])).toEqual([audioId])
  })

  it('a follower that would overlap goes to a free track instead of overwriting', () => {
    const { p, a, b, text } = magnetProject()
    setMainMagnet(p, false)
    // Title over A at 1 s, a blocker (over B, which gets deleted) at 4.2-4.6 s.
    const t1 = addClip(p, createTextClip({ trackId: text.id, start: S(1) }, {}, S(1)))
    addClip(p, createTextClip({ trackId: text.id, start: S(4.2) }, {}, S(0.4)))
    const st = createEditorStore(p)
    void b
    st.getState().apply('Move', (d) => moveClips(d, [a.id], 0)) // no-op
    st.getState().apply('Move', (d) => {
      deleteClips(d, [b.id])
      moveClips(d, [a.id], S(2.8))
    })
    const q = st.getState().project
    expect(q.clips[t1.id].start).toBe(S(3.8))
    expect(q.clips[t1.id].trackId).not.toBe(text.id)
    expect(validateProject(q)).toEqual([])
  })

  it('drags can opt out of the post-pass (they carry companions themselves)', () => {
    const { p, b, title } = magnetProject()
    setMainMagnet(p, false)
    const st = createEditorStore(p)
    st.getState().apply('Move', (d) => moveClips(d, [b.id], S(1)), { linkage: false })
    expect(st.getState().project.clips[title.id].start).toBe(S(5))
  })

  it('locked tracks never move', () => {
    const { p, b, title, text } = magnetProject()
    text.locked = true
    const st = createEditorStore(p)
    st.getState().apply('Delete', (d) => deleteClips(d, [Object.values(d.clips).find((c) => c.start === 0 && c.trackId === mainTrack(d)!.id)!.id]))
    expect(st.getState().project.clips[title.id].start).toBe(S(5))
    expect(st.getState().project.clips[b.id].start).toBe(0)
  })
})

describe('paste on a chosen track', () => {
  it('prefers the aimed track when the clip fits there', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addVideo(p, 0, main, S(2))
    const upper = addTrack(p, 'video', 0)
    const [id] = pasteClips(p, [p.clips[a.id]], S(4), { preferTrackId: upper.id })
    expect(p.clips[id]).toMatchObject({ trackId: upper.id, start: S(4) })
    // An audio track can't take a video clip: falls back to the clip's own track.
    const [id2] = pasteClips(p, [p.clips[a.id]], S(8), { preferTrackId: audioTrack(p) })
    expect(p.clips[id2].trackId).not.toBe(audioTrack(p))
  })
})
