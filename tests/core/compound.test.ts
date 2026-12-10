import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import {
  addClip,
  addTrack,
  createTextClip,
  createVideoClip,
  createAudioClip,
  moveClip,
  setClipSpeed,
  splitClip,
  trimClipEnd,
  trimClipStart,
  validateProject,
  type CompoundClip,
  type Project
} from '@core/index'
import { clipGainAt, flattenLayers, gainAt, resolveAudio, resolveFrame } from '@core/composition/resolve'
import {
  assertCanPlaceSequence,
  breakApartCompound,
  closeCompound,
  createCompound,
  MAX_COMPOUND_DEPTH,
  openCompound,
  pruneSequences,
  rootView
} from '@core/timeline/compound'
import { migrateProject } from '@core/model/migrations'
import { createEditorStore } from '@core/store/editorStore'
import { mediaUsageCount } from '@core/model/queries'
import { planDirect } from '@core/export/directPlan'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

/** Video 0-4 s (from source 1 s) on the main track, a title 1-3 s above, music 0-5 s. */
function setup() {
  const p = baseProject()
  const vt = videoTrack(p)
  const tt = addTrack(p, 'text', 0).id
  const v = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: 0 }), sourceIn: S(1), duration: S(4) })
  const t = addClip(p, createTextClip({ trackId: tt, start: S(1) }, { content: 'Hi' }, S(2)))
  const a = addClip(p, { ...createAudioClip(p.media.med_a, { trackId: audioTrack(p), start: 0 }), duration: S(5) })
  return { p, vt, tt, v: v.id, t: t.id, a: a.id }
}

const compound = (p: Project, id: string) => p.clips[id] as CompoundClip

describe('create compound clip', () => {
  it('replaces the clips by one compound on the lowest track at the earliest start', () => {
    const { p, vt, v, t } = setup()
    const id = createCompound(p, [t, v])
    const c = compound(p, id)
    expect(c.type).toBe('compound')
    expect(c.trackId).toBe(vt)
    expect(c.start).toBe(0)
    expect(c.duration).toBe(S(4))
    expect(p.clips[v]).toBeUndefined()
    expect(p.clips[t]).toBeUndefined()
    const seq = p.sequences![c.sequenceId]
    expect(Object.keys(seq.clips).sort()).toEqual([t, v].sort())
    expect(seq.clips[t].start).toBe(S(1))
    expect(validateProject(p)).toEqual([])
  })

  it('offsets inner clips to the earliest start', () => {
    const { p, v, t } = setup()
    moveClip(p, v, S(2))
    const id = createCompound(p, [v, t])
    const c = compound(p, id)
    expect(c.start).toBe(S(1))
    const seq = p.sequences![c.sequenceId]
    expect(seq.clips[t].start).toBe(0)
    expect(seq.clips[v].start).toBe(S(1))
  })

  it('is one undo step in the store', () => {
    const { p, v, t } = setup()
    const store = createEditorStore(p)
    const r = store.getState().apply('Create compound clip', (d) => createCompound(d, [v, t]))
    expect(r.ok).toBe(true)
    expect(Object.values(store.getState().project.clips).some((c) => c.type === 'compound')).toBe(true)
    store.getState().undo()
    expect(store.getState().project.clips[v]).toBeDefined()
    expect(store.getState().project.clips[t]).toBeDefined()
  })
})

describe('resolve recursion', () => {
  it('renders the inner clips as a nested frame at sequence time', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const f = resolveFrame(p, S(1.5))
    expect(f.layers).toHaveLength(1)
    const L = f.layers[0]
    expect(L.type).toBe('compound')
    expect(L.box.width).toBe(p.settings.width)
    expect(L.nested!.layers.map((l) => l.type)).toEqual(['video', 'text'])
    const inner = L.nested!.layers[0]
    expect(inner.clipId).toBe(`${id}/${v}`)
    expect(inner.srcClip?.id).toBe(v)
    // Same source time as before compounding.
    expect(inner.sourceTime).toBe(S(2.5))
    expect(flattenLayers(f)).toHaveLength(3)
  })

  it('follows trims, speed and the compound transform', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    trimClipStart(p, id, S(1))
    let c = compound(p, id)
    expect(c.sourceIn).toBe(S(1))
    expect(resolveFrame(p, S(1)).layers[0].nested!.layers[0].sourceTime).toBe(S(2))
    setClipSpeed(p, id, 2)
    c = compound(p, id)
    expect(c.duration).toBe(S(1.5))
    const L = resolveFrame(p, S(1.5)).layers[0]
    // 0.5 s into the clip at 2x = sequence 2 s → source 3 s.
    expect(L.nested!.layers[0].sourceTime).toBe(S(3))
    expect(L.nested!.layers[0].timeRate).toBe(2)
    p.clips[id] = produce(c, (d) => {
      d.visual.transform.scaleX = 0.5
      d.visual.transform.scaleY = 0.5
    })
    expect(resolveFrame(p, S(1.5)).layers[0].box.width).toBe(p.settings.width / 2)
  })

  it('caps trims at the sequence end', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    trimClipEnd(p, id, S(10))
    expect(compound(p, id).duration).toBe(S(4))
  })

  it('mixes the inner audio under the compound envelope', () => {
    const { p, v, a } = setup()
    // The video carries audio, plus a music clip: compound both.
    const id = createCompound(p, [v, a])
    const segs = resolveAudio(p)
    expect(segs.map((s) => s.clipId).sort()).toEqual([`${id}/${a}`, `${id}/${v}`].sort())
    const vs = segs.find((s) => s.clipId === `${id}/${v}`)!
    expect(vs.start).toBe(0)
    expect(vs.sourceIn).toBe(S(1))
    expect(vs.mediaId).toBe('med_v')
    expect(gainAt(vs, S(1))).toBeCloseTo(1)
    // Compound volume and fade apply on top.
    p.clips[id] = produce(compound(p, id), (d) => {
      d.audio.volume = 0.5
      d.audio.fadeOut = S(1)
    })
    const vs2 = resolveAudio(p).find((s) => s.clipId === `${id}/${v}`)!
    expect(clipGainAt(vs2, S(1))).toBeCloseTo(0.5)
    expect(clipGainAt(vs2, S(4.5))).toBe(0) // past the video's end
    expect(clipGainAt(resolveAudio(p).find((s) => s.clipId === `${id}/${a}`)!, S(4.5))).toBeCloseTo(0.25, 1)
  })

  it('maps trims and speed into the flattened audio', () => {
    const { p, v } = setup()
    const id = createCompound(p, [v])
    trimClipStart(p, id, S(1))
    setClipSpeed(p, id, 2)
    const s = resolveAudio(p).find((x) => x.clipId === `${id}/${v}`)!
    expect(s.start).toBe(S(1))
    expect(s.sourceIn).toBe(S(2))
    expect(s.speed).toBe(2)
    expect(s.duration).toBe(S(1.5))
    // Muting the compound silences it.
    p.clips[id] = produce(compound(p, id), (d) => void (d.audio.muted = true))
    expect(resolveAudio(p).filter((x) => x.clipId.startsWith(id))).toHaveLength(0)
  })

  it('falls back to rendered frames in the direct export planner', () => {
    const { p, v, t } = setup()
    createCompound(p, [v, t])
    const plan = planDirect(30, (i) => resolveFrame(p, Math.round((i * 1e6) / 30)), (i) => Math.round((i * 1e6) / 30))
    // Either a full fallback reason or render segments, never a plain FFmpeg cut of the compound.
    if (!plan.ok) expect(plan.reason).toBeTruthy()
    else expect(plan.plan.segments.every((s) => s.kind !== 'video')).toBe(true)
  })
})

describe('split / trim mapping', () => {
  it('split halves share the sequence with different in-points', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const [l, r] = splitClip(p, id, S(1.5))!
    const L = compound(p, l)
    const R = compound(p, r)
    expect(L.sequenceId).toBe(R.sequenceId)
    expect(L.sourceIn).toBe(0)
    expect(R.sourceIn).toBe(S(1.5))
    expect(resolveFrame(p, S(2)).layers[0].nested!.layers[0].sourceTime).toBe(S(3))
    expect(validateProject(p)).toEqual([])
  })
})

describe('break apart', () => {
  it('round-trips the original clips at the same times', () => {
    const { p, vt, tt, v, t } = setup()
    const before = { v: { ...p.clips[v] }, t: { ...p.clips[t] } }
    const id = createCompound(p, [v, t])
    const ids = breakApartCompound(p, id)
    expect(ids).toHaveLength(2)
    const back = ids.map((x) => p.clips[x])
    const bv = back.find((c) => c.type === 'video')!
    const bt = back.find((c) => c.type === 'text')!
    expect(bv.start).toBe(before.v.start)
    expect(bv.duration).toBe(before.v.duration)
    expect(bv.trackId).toBe(vt)
    expect(bv.type === 'video' && bv.sourceIn).toBe(S(1))
    expect(bt.start).toBe(before.t.start)
    expect(bt.trackId).toBe(tt)
    expect(p.sequences).toEqual({})
    expect(validateProject(p)).toEqual([])
  })

  it('restores only the visible part of a trimmed, sped-up compound', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    trimClipStart(p, id, S(2))
    // Shows sequence 2-4 s: video 2-4 (source 3-5), text 2-3.
    const ids = breakApartCompound(p, id)
    const bv = ids.map((x) => p.clips[x]).find((c) => c.type === 'video')!
    const bt = ids.map((x) => p.clips[x]).find((c) => c.type === 'text')!
    expect(bv.start).toBe(S(2))
    expect(bv.duration).toBe(S(2))
    expect(bv.type === 'video' && bv.sourceIn).toBe(S(3))
    expect(bt.start).toBe(S(2))
    expect(bt.duration).toBe(S(1))

    const s2 = setup()
    const id2 = createCompound(s2.p, [s2.v])
    setClipSpeed(s2.p, id2, 2)
    const [vid] = breakApartCompound(s2.p, id2)
    const c2 = s2.p.clips[vid]
    expect(c2.duration).toBe(S(2))
    expect(c2.type === 'video' && c2.speed).toBe(2)
    expect(validateProject(s2.p)).toEqual([])
  })

  it('keeps the sequence while another compound still uses it', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const [l, r] = splitClip(p, id, S(2))!
    const seq = compound(p, l).sequenceId
    breakApartCompound(p, l)
    expect(p.sequences![seq]).toBeDefined()
    breakApartCompound(p, r)
    expect(p.sequences![seq]).toBeUndefined()
  })
})

describe('open / close for editing', () => {
  it('swaps the sequence in, edits show in the parent, and rootView closes all levels', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const store = createEditorStore(p)
    const st = () => store.getState()
    expect(st().apply('Open compound clip', (d) => openCompound(d, id, 0)).ok).toBe(true)
    expect(Object.keys(st().project.clips).sort()).toEqual([t, v].sort())
    // Edit inside: move the title later (undoable).
    expect(st().apply('Move', (d) => moveClip(d, t, S(2))).ok).toBe(true)
    const root = rootView(st().project)
    expect(root.openSequences).toBeUndefined()
    expect(root.clips[id]).toBeDefined()
    expect(root.sequences![compound(root, id).sequenceId].clips[t].start).toBe(S(2))
    expect(validateProject(root)).toEqual([])
    // The parent shows the edit.
    const f = resolveFrame(root, S(2.5))
    expect(f.layers[0].nested!.layers.some((l) => l.type === 'text')).toBe(true)
    st().undo()
    expect(st().project.clips[t].start).toBe(S(1))
    expect(st().apply('Close compound clip', (d) => closeCompound(d)).ok).toBe(true)
    expect(st().project.clips[id]).toBeDefined()
    expect(st().project.openSequences).toBeUndefined()
  })

  it('migrates a saved project with an open compound to its root', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    openCompound(p, id)
    const loaded = migrateProject(JSON.parse(JSON.stringify(p)))
    expect(loaded.openSequences).toBeUndefined()
    expect(loaded.clips[id]).toBeDefined()
    expect(validateProject(loaded)).toEqual([])
  })

  it('counts media used inside compounds', () => {
    const { p, v, t } = setup()
    createCompound(p, [v, t])
    expect(mediaUsageCount(p, 'med_v')).toBe(1)
  })
})

describe('nesting limits', () => {
  it('refuses cycles', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const seq = compound(p, id).sequenceId
    openCompound(p, id)
    expect(() => assertCanPlaceSequence(p, seq)).toThrow(/itself/)
    // A resolver guard also stops a corrupt self-reference.
    const bad = rootView(p)
    const inner = bad.sequences![seq]
    const self = { ...compound(bad, id), id: 'clp_self', trackId: inner.tracks[0].id, start: S(10) }
    const cyc = { ...bad, sequences: { [seq]: { ...inner, clips: { ...inner.clips, clp_self: self } } } }
    expect(() => resolveFrame(cyc, S(1))).not.toThrow()
    expect(() => resolveAudio(cyc)).not.toThrow()
  })

  it('limits the nesting depth', () => {
    const { p, v } = setup()
    let id = v
    for (let i = 0; i < MAX_COMPOUND_DEPTH; i++) id = createCompound(p, [id])
    expect(() => createCompound(p, [id])).toThrow(/levels/)
    // Deeply nested content still resolves to the original video.
    const all = flattenLayers(resolveFrame(p, S(1)))
    expect(all.filter((l) => l.type === 'video')).toHaveLength(1)
    expect(all.find((l) => l.type === 'video')!.sourceTime).toBe(S(2))
    pruneSequences(p)
    expect(Object.keys(p.sequences!)).toHaveLength(MAX_COMPOUND_DEPTH)
  })
})

describe('copy / paste', () => {
  it('pastes a compound into another project with its sequence', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const a = createEditorStore(p)
    a.getState().select([id])
    expect(a.getState().copySelection()).toBe(1)
    const other = setup().p
    const b = createEditorStore(other)
    b.setState({ clipboard: a.getState().clipboard, clipboardSequences: a.getState().clipboardSequences })
    const r = b.getState().paste()
    expect(r.ok).toBe(true)
    expect(validateProject(b.getState().project)).toEqual([])
    // Pasting into its own sequence is refused.
    a.getState().apply('Open', (d) => openCompound(d, id))
    expect(a.getState().paste().ok).toBe(false)
  })
})

describe('templates', () => {
  it('saves and applies a compound clip with its contents', async () => {
    const { createEditTemplate, applyEditTemplate, parseEditTemplate } = await import('@core/templates/editTemplates')
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const tpl = parseEditTemplate(JSON.parse(JSON.stringify(createEditTemplate(p, [id], { name: 'C' }))))!
    expect(tpl).not.toBeNull()
    expect(Object.keys(tpl.project.sequences ?? {})).toHaveLength(1)
    const target = baseProject()
    const r = applyEditTemplate(target, tpl, { at: S(10), ripple: false })
    const placed = r.clipIds.map((x) => target.clips[x]).find((c) => c.type === 'compound') as CompoundClip
    expect(placed).toBeDefined()
    expect(target.sequences![placed.sequenceId]).toBeDefined()
    expect(validateProject(target)).toEqual([])
    const f = resolveFrame(target, S(11.5))
    expect(flattenLayers(f).some((l) => l.type === 'video' && l.sourceTime === S(2.5))).toBe(true)
  })
})

describe('rootView', () => {
  it('drops sequences nothing uses (deleted compound) but keeps the in-memory project intact', () => {
    const { p, v, t } = setup()
    const id = createCompound(p, [v, t])
    const seq = compound(p, id).sequenceId
    delete p.clips[id]
    expect(p.sequences![seq]).toBeDefined()
    expect(rootView(p).sequences).toEqual({})
    expect(p.sequences![seq]).toBeDefined()
    const q = setup().p
    expect(rootView(q)).toBe(q)
  })
})
