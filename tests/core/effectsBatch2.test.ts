import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, resolveFrame, type Project, type VideoClip } from '@core/index'
import { addEffectSegment, EFFECT_SEGMENT_DURATION, setAdjustmentApplyTo } from '../../src/core/timeline/adjustment'
import { validateProject } from '../../src/core/model/validate'
import { migrateProject } from '../../src/core/model/migrations'
import { S, baseProject, videoTrack } from './fixtures'

/** Main track with a 10 s video, a PiP overlay track above it. */
function withOverlay(): { p: Project; main: string; pip: string } {
  const p = baseProject()
  const tr = videoTrack(p)
  const main = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: 0 }) as VideoClip), duration: S(10) }).id
  const over = addTrack(p, 'video', 0)
  const pip = addClip(p, createClipForMedia(p.media.med_i, { trackId: over.id, start: 0 })).id
  return { p, main, pip }
}

describe('effect / filter segments (FX-004, FX-022)', () => {
  it('a dropped effect becomes a 2 s adjustment segment with that effect', () => {
    const { p } = withOverlay()
    const id = addEffectSegment(p, S(3), { kind: 'effect', type: 'vhs' })
    const c = p.clips[id]
    expect(c.type).toBe('adjustment')
    expect(c.start).toBe(S(3))
    expect(c.duration).toBe(EFFECT_SEGMENT_DURATION)
    expect(EFFECT_SEGMENT_DURATION).toBe(S(2))
    expect(c.type === 'adjustment' && c.visual.effects.map((e) => e.type)).toEqual(['vhs'])
    expect(c.name).toBe('VHS')
    expect(validateProject(p)).toEqual([])
    // Affects only 3–5 s.
    const ids = (t: number) => resolveFrame(p, t).layers.map((l) => l.clipId)
    expect(ids(S(2.9))).not.toContain(id)
    expect(ids(S(3))).toContain(id)
    expect(ids(S(4.99))).toContain(id)
    expect(ids(S(5))).not.toContain(id)
  })

  it('a dropped filter becomes a segment carrying the filter', () => {
    const { p } = withOverlay()
    const id = addEffectSegment(p, S(1), { kind: 'filter', presetId: 'teal-orange', name: 'Teal & Orange' })
    const c = p.clips[id]
    expect(c.type === 'adjustment' && c.visual.filter).toEqual({ presetId: 'teal-orange', intensity: 0.8 })
    expect(c.name).toBe('Teal & Orange')
  })

  it('rejects unknown effects and bad spans', () => {
    const { p } = withOverlay()
    expect(() => addEffectSegment(p, S(1), { kind: 'effect', type: 'nope' as never })).toThrow()
    expect(() => addEffectSegment(p, S(1), { kind: 'effect', type: 'vhs' }, 0)).toThrow()
    expect(() => addEffectSegment(p, NaN, { kind: 'effect', type: 'vhs' })).toThrow()
    expect(() => addEffectSegment(p, S(1), { kind: 'filter', presetId: '', name: '' })).toThrow()
    // Negative drop times clamp to 0.
    expect(p.clips[addEffectSegment(p, -5, { kind: 'effect', type: 'vhs' })].start).toBe(0)
  })

  it('overlapping segments go on separate adjustment tracks', () => {
    const { p } = withOverlay()
    const a = addEffectSegment(p, S(1), { kind: 'effect', type: 'vhs' })
    const b = addEffectSegment(p, S(2), { kind: 'effect', type: 'glitch' })
    expect(p.clips[a].trackId).not.toBe(p.clips[b].trackId)
    expect(validateProject(p)).toEqual([])
  })

  it('"Main track only" composites the segment right above the main track (below overlays)', () => {
    const { p, main, pip } = withOverlay()
    const id = addEffectSegment(p, 0, { kind: 'effect', type: 'grayscale' })
    // Default: above the footage tracks => after the PiP in bottom-to-top order.
    let order = resolveFrame(p, S(1)).layers.map((l) => l.clipId)
    expect(order.indexOf(id)).toBeGreaterThan(order.indexOf(pip))
    setAdjustmentApplyTo(p, [id], 'main')
    order = resolveFrame(p, S(1)).layers.map((l) => l.clipId)
    expect(order).toEqual([main, id, pip])
    expect(() => setAdjustmentApplyTo(p, [main], 'main')).toThrow()
    expect(() => setAdjustmentApplyTo(p, [id], 'x' as never)).toThrow()
    // Hidden segment track: nothing drawn.
    p.tracks.find((t) => t.id === p.clips[id].trackId)!.hidden = true
    expect(resolveFrame(p, S(1)).layers.map((l) => l.clipId)).toEqual([main, pip])
  })

  it('old projects get applyTo = below on load', () => {
    const { p } = withOverlay()
    const id = addEffectSegment(p, 0, { kind: 'effect', type: 'vhs' })
    const raw = JSON.parse(JSON.stringify(p))
    delete raw.clips[id].applyTo
    const m = migrateProject(raw)
    expect(m.clips[id].type === 'adjustment' && m.clips[id].applyTo).toBe('below')
  })
})
