import { describe, expect, it } from 'vitest'
import {
  addClip,
  addMarker,
  addTrack,
  applyEditTemplate,
  autoFill,
  canReplaceWith,
  createAdjustmentClip,
  createClipForMedia,
  createEditTemplate,
  createImageClip,
  createProject,
  createTextClip,
  createVideoClip,
  defaultPlacement,
  parseEditTemplate,
  replaceClipMedia,
  setTransition,
  templateDurationOf,
  templateSlots,
  validateProject,
  type MediaAsset,
  type Project,
  type VideoClip
} from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { S, audioMedia, audioTrack, baseProject, imageMedia, videoMedia, videoTrack } from './fixtures'

/** An "intro": two clips with a transition, a title over them, a zoom key, music, an adjustment layer and a marker. */
function introProject(): { p: Project; ids: Record<string, string> } {
  const p = baseProject()
  p.media.med_v2 = videoMedia('med_v2', 8)
  const main = videoTrack(p)
  const a = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: main, start: S(5) }), duration: S(2), sourceIn: S(1) }) as VideoClip
  a.keyframes['visual.transform.scale'] = [
    { id: 'k1', time: 0, value: 1, easing: 'linear' },
    { id: 'k2', time: S(2), value: 1.3, easing: 'linear' }
  ]
  a.visual.filter = { id: 'warm', intensity: 0.6 } as never
  const b = addClip(p, { ...createVideoClip(p.media.med_v2, { trackId: main, start: S(7) }), duration: S(3), speed: 2 })
  setTransition(p, a.id, b.id, 'crossfade' as never, S(0.5))
  const text = addTrack(p, 'text')
  const title = addClip(p, { ...createTextClip({ trackId: text.id, start: S(5.5) }, { content: 'GAME DAY' }), duration: S(3) })
  const adjTrack = addTrack(p, 'video', 0)
  adjTrack.adjustment = true
  const adj = addClip(p, { ...createAdjustmentClip({ trackId: adjTrack.id, start: S(5) }), duration: S(5) })
  const music = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(5) }), duration: S(5) })
  addMarker(p, S(6), 'beat')
  addMarker(p, S(20), 'outside')
  // Something not in the template.
  const other = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: main, start: S(20) }), duration: S(2) })
  return { p, ids: { a: a.id, b: b.id, title: title.id, adj: adj.id, music: music.id, other: other.id } }
}

function fresh(): Project {
  const p = createProject('Target')
  p.media.new1 = videoMedia('new1', 6, { path: '/tmp/new1.mp4' })
  p.media.new2 = videoMedia('new2', 20, { path: '/tmp/new2.mp4' })
  p.media.photo = imageMedia('photo')
  return p
}

describe('edit templates: saving', () => {
  it('saves a selection as a mini project starting at 0 with video/photo placeholders', () => {
    const { p, ids } = introProject()
    const tpl = createEditTemplate(p, [ids.a, ids.b, ids.title, ids.adj, ids.music], { name: 'Intro', kind: 'intro' })
    expect(validateProject(tpl.project)).toEqual([])
    expect(templateDurationOf(tpl)).toBe(S(5))
    expect(Object.keys(tpl.project.clips).sort()).toEqual([ids.a, ids.b, ids.title, ids.adj, ids.music].sort())
    expect(tpl.project.clips[ids.a].start).toBe(0)
    expect(tpl.slots.sort()).toEqual([ids.a, ids.b].sort())
    expect(Object.keys(tpl.project.transitions)).toHaveLength(1)
    expect(tpl.project.markers.map((m) => m.time)).toEqual([S(1)])
    // Layering preserved: adjustment on top, then text, then main, then audio.
    expect(tpl.project.tracks.map((t) => t.kind)).toEqual(['video', 'text', 'video', 'audio'])
    expect(tpl.project.tracks[0].adjustment).toBe(true)
    expect(Object.keys(tpl.project.media).sort()).toEqual(['med_a', 'med_v', 'med_v2'])
    const slots = templateSlots(tpl)
    expect(slots.map((s) => [s.label, s.duration, s.needs])).toEqual([
      ['Clip 1', S(2), S(2)],
      ['Clip 2', S(3), S(6)]
    ])
  })

  it('saves the whole edit when nothing is selected, and lets music be a placeholder too', () => {
    const { p, ids } = introProject()
    const tpl = createEditTemplate(p, [], { name: 'All', slots: [ids.a, ids.music] })
    expect(Object.keys(tpl.project.clips)).toHaveLength(6)
    expect(templateSlots(tpl).map((s) => s.accepts)).toEqual(['visual', 'audio'])
    expect(tpl.slots).not.toContain(ids.b)
  })

  it('drops the separated sound of placeholder footage and keeps it for kept footage', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    separateAudio(p, v.id)
    const linked = Object.values(p.clips).find((c) => c.type === 'audio')!
    const asSlot = createEditTemplate(p, [v.id, linked.id], { name: 'x' })
    expect(Object.keys(asSlot.project.clips)).toEqual([v.id])
    expect((asSlot.project.clips[v.id] as VideoClip).audioDetached).toBe(false)
    const kept = createEditTemplate(p, [v.id], { name: 'x', slots: [] })
    expect(Object.keys(kept.project.clips).sort()).toEqual([v.id, linked.id].sort())
  })

  it('round-trips through JSON and rejects junk', () => {
    const { p, ids } = introProject()
    const tpl = createEditTemplate(p, [ids.a, ids.b, ids.title], { name: 'Intro', kind: 'intro' })
    const back = parseEditTemplate(JSON.parse(JSON.stringify(tpl)))!
    expect(back).not.toBeNull()
    expect(back.slots).toEqual(tpl.slots)
    expect(back.kind).toBe('intro')
    expect(parseEditTemplate(null)).toBeNull()
    expect(parseEditTemplate({ format: 'nope' })).toBeNull()
    expect(parseEditTemplate({ ...tpl, project: { ...tpl.project, clips: {} } })).toBeNull()
    const overlap = JSON.parse(JSON.stringify(tpl))
    overlap.project.clips[ids.b].start = 0
    expect(parseEditTemplate(overlap)).toBeNull()
    const relPath = JSON.parse(JSON.stringify(tpl))
    relPath.project.media.med_v.path = '../../etc/passwd'
    expect(parseEditTemplate(relPath)).toBeNull()
    const badSlot = { ...JSON.parse(JSON.stringify(tpl)), slots: [ids.title, 'zzz', ids.a] }
    expect(parseEditTemplate(badSlot)!.slots).toEqual([ids.a])
  })
})

describe('edit templates: applying', () => {
  it('fills placeholders with new footage, keeping length, look, keyframes and transitions', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a, ids.b, ids.title, ids.adj, ids.music], { name: 'Intro', kind: 'intro' })
    const p = fresh()
    const slots = templateSlots(tpl)
    const r = applyEditTemplate(p, tpl, { at: 0, ripple: true, fills: { [slots[0].clipId]: 'new1', [slots[1].clipId]: 'new2' } })
    expect(validateProject(p)).toEqual([])
    expect(r.warnings).toEqual([])
    const a = p.clips[r.slotClips[slots[0].clipId]] as VideoClip
    const b = p.clips[r.slotClips[slots[1].clipId]] as VideoClip
    expect([a.mediaId, a.start, a.duration, a.sourceIn]).toEqual(['new1', 0, S(2), 0])
    expect([b.mediaId, b.start, b.duration, b.speed]).toEqual(['new2', S(2), S(3), 2])
    expect(a.keyframes['visual.transform.scale'].map((k) => k.value)).toEqual([1, 1.3])
    expect((a.visual.filter as unknown as { id: string }).id).toBe('warm')
    expect(Object.values(p.transitions)).toHaveLength(1)
    expect(Object.values(p.transitions)[0]).toMatchObject({ fromClipId: a.id, toClipId: b.id })
    // Sample footage replaced everywhere isn't added; kept music is.
    expect(Object.values(p.media).map((m) => m.path).sort()).toEqual(['/tmp/med_a.mp3', '/tmp/new1.mp4', '/tmp/new2.mp4', '/tmp/photo.png'])
    expect(p.markers.map((m) => m.time)).toEqual([S(1)])
    // Layering: adjustment above text above footage.
    const idx = (id: string) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId)
    const adj = r.clipIds.find((id) => p.clips[id].type === 'adjustment')!
    const title = r.clipIds.find((id) => p.clips[id].type === 'text')!
    expect(idx(adj)).toBeLessThan(idx(title))
    expect(idx(title)).toBeLessThan(idx(a.id))
    expect(p.tracks[idx(adj)].adjustment).toBe(true)
  })

  it('an intro pushes the existing video right on every track', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a, ids.b, ids.title], { name: 'Intro', kind: 'intro' })
    const p = fresh()
    const main = videoTrack(p)
    const existing = addClip(p, { ...createClipForMedia(p.media.new2, { trackId: main, start: 0 }) })
    const txt = addTrack(p, 'text')
    const caption = addClip(p, createTextClip({ trackId: txt.id, start: S(1) }))
    addMarker(p, S(3), 'goal')
    const r = applyEditTemplate(p, tpl, { ...defaultPlacement('intro', p, S(9)) })
    expect(validateProject(p)).toEqual([])
    expect(r.at).toBe(0)
    expect(p.clips[existing.id].start).toBe(S(5))
    expect(p.clips[caption.id].start).toBe(S(6))
    expect(p.markers.map((m) => m.time)).toContain(S(8))
    // The template's footage went on the main track, its title on the existing text track.
    const tplVideo = r.clipIds.map((id) => p.clips[id]).filter((c) => c.type === 'video')
    expect(tplVideo.every((c) => c.trackId === main)).toBe(true)
    expect(r.clipIds.map((id) => p.clips[id]).find((c) => c.type === 'text')!.trackId).toBe(txt.id)
  })

  it('a ripple insert inside a clip snaps to its nearest edge', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a, ids.b], { name: 'Mid' })
    const p = fresh()
    const c = addClip(p, createClipForMedia(p.media.new2, { trackId: videoTrack(p), start: 0 }))
    const r = applyEditTemplate(p, tpl, { at: S(15), ripple: true })
    expect(r.at).toBe(S(20))
    expect(p.clips[c.id].start).toBe(0)
    expect(validateProject(p)).toEqual([])
  })

  it('an overlay goes on new tracks above what is already playing and pushes nothing', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.title, ids.adj], { name: 'Lower third', kind: 'overlay' })
    const p = fresh()
    const main = videoTrack(p)
    const footage = addClip(p, createClipForMedia(p.media.new2, { trackId: main, start: 0 }))
    const r = applyEditTemplate(p, tpl, defaultPlacement('overlay', p, S(4)))
    expect(validateProject(p)).toEqual([])
    expect(p.clips[footage.id].start).toBe(0)
    const placed = r.clipIds.map((id) => p.clips[id])
    expect(Math.min(...placed.map((c) => c.start))).toBe(S(4))
    const mainIdx = p.tracks.findIndex((t) => t.id === main)
    for (const c of placed) expect(p.tracks.findIndex((t) => t.id === c.trackId)).toBeLessThan(mainIdx)
  })

  it('an outro goes after the end', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a], { name: 'Outro', kind: 'outro' })
    const p = fresh()
    addClip(p, createClipForMedia(p.media.new1, { trackId: videoTrack(p), start: 0 }))
    const r = applyEditTemplate(p, tpl, defaultPlacement('outro', p, 0))
    expect(r.at).toBe(S(6))
    expect(p.clips[r.clipIds[0]].trackId).toBe(videoTrack(p))
  })

  it('unfilled placeholders keep the sample footage (reusing a library asset with the same file)', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a, ids.b], { name: 'x' })
    const p = fresh()
    p.media.mine = { ...videoMedia('mine', 10), path: '/tmp/med_v.mp4' }
    const r = applyEditTemplate(p, tpl, { at: 0, ripple: false })
    const clips = r.clipIds.map((id) => p.clips[id] as VideoClip).sort((x, y) => x.start - y.start)
    expect(clips[0].mediaId).toBe('mine')
    expect(p.media[clips[1].mediaId].path).toBe('/tmp/med_v2.mp4')
    expect(clips[0].sourceIn).toBe(S(1))
    expect(validateProject(p)).toEqual([])
  })

  it('shortens a slot when the new video is too short and says so', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a, ids.b], { name: 'x' })
    const p = fresh()
    p.media.short = videoMedia('short', 4)
    const second = templateSlots(tpl)[1]
    const r = applyEditTemplate(p, tpl, { at: 0, ripple: true, fills: { [second.clipId]: 'short' } })
    expect(p.clips[r.slotClips[second.clipId]].duration).toBe(S(2))
    expect(r.warnings[0]).toMatch(/Clip 2: .*1\.0 s shorter/)
    expect(Object.values(p.transitions)).toHaveLength(1)
    expect(validateProject(p)).toEqual([])
  })

  it('photos can fill video placeholders and keep the slot length', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a, ids.b], { name: 'x' })
    const p = fresh()
    const slots = templateSlots(tpl)
    const r = applyEditTemplate(p, tpl, { at: 0, ripple: true, fills: autoFill(slots, [p.media.photo, p.media.new1]) })
    const first = p.clips[r.slotClips[slots[0].clipId]]
    expect(first.type).toBe('image')
    expect(first.duration).toBe(S(2))
    expect(first.keyframes['visual.transform.scale']).toHaveLength(2)
    expect((p.clips[r.slotClips[slots[1].clipId]] as VideoClip).mediaId).toBe('new1')
    expect(validateProject(p)).toEqual([])
  })

  it('rejects media that cannot go in a placeholder', () => {
    const { p: source, ids } = introProject()
    const tpl = createEditTemplate(source, [ids.a], { name: 'x' })
    const p = fresh()
    p.media.song = audioMedia('song')
    expect(() => applyEditTemplate(p, tpl, { at: 0, ripple: false, fills: { [tpl.slots[0]]: 'song' } })).toThrow(/can't go/)
  })

  it('applying twice gives independent copies (new ids, groups)', () => {
    const { p: source, ids } = introProject()
    source.clips[ids.title].groupId = 'g1'
    source.clips[ids.adj].groupId = 'g1'
    const tpl = createEditTemplate(source, [ids.title], { name: 'x', kind: 'overlay' })
    expect(Object.keys(tpl.project.clips)).toHaveLength(2) // group member came along
    const p = fresh()
    const r1 = applyEditTemplate(p, tpl, { at: 0, ripple: false })
    const r2 = applyEditTemplate(p, tpl, { at: 0, ripple: false })
    expect(new Set([...r1.clipIds, ...r2.clipIds]).size).toBe(4)
    expect(p.clips[r1.clipIds[0]].groupId).not.toBe(p.clips[r2.clipIds[0]].groupId)
    expect(validateProject(p)).toEqual([])
  })
})

describe('replace clip media', () => {
  it('keeps id, place, effects; drops footage-specific data', () => {
    const p = baseProject()
    p.media.other = videoMedia('other', 30)
    const v = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: S(1) }), duration: S(3), sourceIn: S(2) }) as VideoClip
    v.followCam = { zoom: 1.5 } as never
    v.keyframes['visual.transform.x'] = [{ id: 'k', time: 0, value: 0.4, easing: 'linear' }]
    v.keyframes['visual.opacity'] = [{ id: 'o', time: 0, value: 0.5, easing: 'linear' }]
    v.stabilization = { strength: 1 } as never
    separateAudio(p, v.id)
    replaceClipMedia(p, v.id, 'other')
    const n = p.clips[v.id] as VideoClip
    expect([n.mediaId, n.start, n.duration, n.sourceIn]).toEqual(['other', S(1), S(3), 0])
    expect(n.followCam).toBeUndefined()
    expect(n.stabilization).toBeUndefined()
    expect(n.keyframes['visual.transform.x']).toBeUndefined()
    expect(n.keyframes['visual.opacity']).toHaveLength(1)
    expect(n.audioDetached).toBe(false)
    expect(Object.values(p.clips).filter((c) => c.type === 'audio')).toHaveLength(0)
    expect(validateProject(p)).toEqual([])
  })

  it('turns a photo clip into video and back', () => {
    const p = baseProject()
    const img = addClip(p, createImageClip(p.media.med_i, { trackId: videoTrack(p), start: 0 }, S(2)))
    replaceClipMedia(p, img.id, 'med_v')
    expect(p.clips[img.id].type).toBe('video')
    replaceClipMedia(p, img.id, 'med_i')
    expect(p.clips[img.id].type).toBe('image')
    expect(p.clips[img.id].duration).toBe(S(2))
    expect(validateProject(p)).toEqual([])
  })

  it('checks what can replace what', () => {
    const p = baseProject()
    const img = addClip(p, createImageClip(p.media.med_i, { trackId: videoTrack(p), start: 0 }))
    const snd = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    expect(canReplaceWith(img, p.media.med_a)).toBe(false)
    expect(canReplaceWith(snd, p.media.med_v)).toBe(true)
    expect(canReplaceWith(snd, p.media.med_i as MediaAsset)).toBe(false)
    expect(() => replaceClipMedia(p, img.id, 'med_a')).toThrow()
  })
})
