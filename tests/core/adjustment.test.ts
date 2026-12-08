import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, createTextClip, resolveFrame, setTransition, type Project, type VideoClip } from '@core/index'
import { createAdjustmentClip } from '../../src/core/model/factories'
import { addAdjustmentLayer, adjustmentSpan, adjustmentTrackIndex, contentEnd, coverWholeTimeline } from '../../src/core/timeline/adjustment'
import { findOrCreateTrackFor } from '../../src/core/timeline/operations'
import { addKeyframes } from '../../src/core/timeline/keyframeOps'
import { addEffect } from '../../src/core/effects/operations'
import { hitTestLayers } from '../../src/core/composition/geometry'
import { planDirect } from '../../src/core/export/directPlan'
import { validateProject } from '../../src/core/model/validate'
import { migrateProject } from '../../src/core/model/migrations'
import { frameOffsetUs } from '../../src/shared/export'
import { S, baseProject, videoTrack } from './fixtures'

/** Main track with two 4 s cuts of med_v, plus a title on a text track on top. */
function match(): { p: Project; a: string; b: string; title: string } {
  const p = baseProject()
  const tr = videoTrack(p)
  const a = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: 0 }) as VideoClip), duration: S(4) }).id
  const b = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: S(4) }) as VideoClip), duration: S(4), sourceIn: S(4) }).id
  const text = addTrack(p, 'text', 0)
  const title = addClip(p, createTextClip({ trackId: text.id, start: 0 }, { content: '15-0' })).id
  return { p, a, b, title }
}

describe('adjustment layers', () => {
  it('go on a new adjustment track right above the footage (below titles)', () => {
    const { p } = match()
    expect(adjustmentTrackIndex(p)).toBe(1)
    const id = addAdjustmentLayer(p, 0, S(3))
    const c = p.clips[id]
    expect(c.type).toBe('adjustment')
    const ti = p.tracks.findIndex((t) => t.id === c.trackId)
    expect(ti).toBe(1)
    expect(p.tracks[ti]).toMatchObject({ kind: 'video', adjustment: true, name: 'Adjustment 1' })
    expect(p.tracks[0].kind).toBe('text')
    // A second, non-overlapping one reuses the track; an overlapping one gets a new track.
    expect(p.clips[addAdjustmentLayer(p, S(3), S(2))].trackId).toBe(c.trackId)
    expect(p.clips[addAdjustmentLayer(p, S(1), S(1))].trackId).not.toBe(c.trackId)
    // Pasting an adjustment clip also lands on an adjustment track.
    expect(findOrCreateTrackFor(p, 'adjustment', S(10), S(1)).adjustment).toBe(true)
  })

  it('cover the selection, else 5 s from the playhead, and can cover the whole video', () => {
    const { p, a, b, title } = match()
    expect(adjustmentSpan(p, [a, b], S(9))).toEqual({ start: 0, duration: S(8) })
    expect(adjustmentSpan(p, [], S(2))).toEqual({ start: S(2), duration: S(5) })
    const id = addAdjustmentLayer(p, S(2), S(1))
    expect(contentEnd(p)).toBe(S(8))
    coverWholeTimeline(p, id)
    expect(p.clips[id]).toMatchObject({ start: 0, duration: S(8) })
    expect(() => coverWholeTimeline(p, title)).toThrow()
  })

  it('resolve as a full-canvas layer above the footage with keyframed opacity and adjustments', () => {
    const { p, title } = match()
    const id = addAdjustmentLayer(p, 0, S(8))
    const c = p.clips[id]
    if (c.type !== 'adjustment') throw new Error('type')
    c.visual.adjustments.saturation = -1
    addKeyframes(p, id, ['visual.opacity'], 0, { values: { 'visual.opacity': 0 } })
    addKeyframes(p, id, ['visual.opacity'], S(2), { values: { 'visual.opacity': 1 } })
    addEffect(p, id, 'vhs')
    const f = resolveFrame(p, S(1))
    expect(f.layers.map((l) => l.type)).toEqual(['video', 'adjustment', 'text'])
    const L = f.layers[1]
    expect(L.box).toMatchObject({ cx: p.settings.width / 2, cy: p.settings.height / 2, width: p.settings.width, height: p.settings.height, rotation: 0 })
    expect(L.opacity).toBeCloseTo(0.5, 2)
    expect(L.adjustments.saturation).toBe(-1)
    expect(L.effects.map((e) => e.type)).toEqual(['vhs'])
    // Never a canvas hit target: clicks select the footage / title under it.
    const hit = hitTestLayers(f, { x: p.settings.width / 2, y: p.settings.height * 0.9 })
    expect(hit?.type).toBe('video')
    expect(title).toBeTruthy()
    // Outside its span it is gone.
    p.clips[id].duration = S(1)
    expect(resolveFrame(p, S(2)).layers.some((l) => l.type === 'adjustment')).toBe(false)
  })

  it('take no transitions and are never treated as a cut', () => {
    const p = baseProject()
    const tr = addTrack(p, 'video', 0)
    const a = addClip(p, createAdjustmentClip({ trackId: tr.id, start: 0 }, S(2))).id
    const b = addClip(p, createAdjustmentClip({ trackId: tr.id, start: S(2) }, S(2))).id
    expect(() => setTransition(p, a, b, 'cross-dissolve', S(1))).toThrow(/Adjustment/)
  })

  it('make the fast FFmpeg export render those frames itself', () => {
    const { p } = match()
    p.settings.width = 1920
    p.settings.height = 1080
    for (const c of Object.values(p.clips)) if (c.type === 'text') delete p.clips[c.id]
    addAdjustmentLayer(p, S(1), S(1))
    const at = (i: number) => frameOffsetUs(i, 30)
    const r = planDirect(Math.round(8 * 30), (i) => resolveFrame(p, at(i)), at)
    if (!r.ok) throw new Error(r.reason)
    const render = r.plan.segments.filter((s) => s.kind === 'render')
    expect(render).toEqual([{ kind: 'render', startFrame: 30, frames: 30 }])
  })

  it('survive save/load (.cland JSON round trip, migrate + validate)', () => {
    const { p } = match()
    const id = addAdjustmentLayer(p, 0, S(8))
    const c = p.clips[id]
    if (c.type !== 'adjustment') throw new Error('type')
    c.visual.filter = { presetId: 'teal-orange', intensity: 0.7 }
    c.visual.adjustments.contrast = 0.3
    addKeyframes(p, id, ['visual.adjustments.exposure'], S(1), { values: { 'visual.adjustments.exposure': 0.5 } })
    const loaded = migrateProject(JSON.parse(JSON.stringify(p)))
    expect(validateProject(loaded)).toEqual([])
    expect(loaded.clips[id]).toEqual(c)
    expect(loaded.tracks.find((t) => t.id === c.trackId)?.adjustment).toBe(true)
  })
})
