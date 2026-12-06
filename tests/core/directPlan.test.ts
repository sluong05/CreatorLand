import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, createTextClip, resolveFrame, setTransition, type Project, type VideoClip } from '@core/index'
import { planDirect, renderedFrames, type DirectVideoSegment } from '../../src/core/export/directPlan'
import { frameOffsetUs } from '../../src/shared/export'
import { S, baseProject, videoMedia, videoTrack } from './fixtures'

function plan(p: Project, seconds: number, fps = 30) {
  const n = Math.round(seconds * fps)
  const at = (i: number) => frameOffsetUs(i, fps)
  return planDirect(n, (i) => resolveFrame(p, at(i)), at)
}

/** 1920×1080 project with full-frame cuts of med_v on the main track. */
function cuts(): Project {
  const p = baseProject()
  p.settings.width = 1920
  p.settings.height = 1080
  const tr = videoTrack(p)
  addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: 0 }) as VideoClip), duration: S(1), sourceIn: S(2) })
  addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: S(1) }) as VideoClip), duration: S(1), sourceIn: S(7) })
  return p
}

describe('planDirect', () => {
  it('turns cuts into one segment per clip and gaps into colour segments', () => {
    const p = cuts()
    p.settings.background = { type: 'color', color: '#102030' }
    const r = plan(p, 3)
    if (!r.ok) throw new Error(r.reason)
    expect(r.plan.segments.map((s) => [s.kind, s.startFrame, s.frames])).toEqual([
      ['video', 0, 30],
      ['video', 30, 30],
      ['color', 60, 30]
    ])
    expect(r.plan.segments[0]).toMatchObject({ mediaId: 'med_v', sourceTimeUs: S(2) })
    expect(r.plan.segments[1]).toMatchObject({ sourceTimeUs: S(7) })
    expect(r.plan.segments[2]).toMatchObject({ color: '#102030' })
    expect(r.plan.overlays).toEqual([{ startFrame: 0, frames: 90, renderFrame: null, key: '' }])
  })

  it('draws a static title once for its whole stretch', () => {
    const p = cuts()
    const t = addTrack(p, 'text')
    addClip(p, { ...createTextClip({ trackId: t.id, start: S(0.5) }, { content: 'HOME 1 - 0 AWAY' }), duration: S(1) })
    const r = plan(p, 2)
    if (!r.ok) throw new Error(r.reason)
    expect(r.plan.overlays.map((g) => [g.startFrame, g.frames, g.renderFrame])).toEqual([
      [0, 15, null],
      [15, 30, 15],
      [45, 15, null]
    ])
    expect(r.plan.segments).toHaveLength(2)
  })

  it('holds the last frame past the end of the file and supports freeze frames as stills', () => {
    const p = baseProject()
    p.settings.width = 1920
    p.settings.height = 1080
    p.media.med_s = videoMedia('med_s', 1)
    const tr = videoTrack(p)
    addClip(p, { ...(createClipForMedia(p.media.med_s, { trackId: tr, start: 0 }) as VideoClip), duration: S(2), sourceIn: S(0.5) })
    addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: S(2) }) as VideoClip), duration: S(1), sourceIn: S(3), freezeFrame: true })
    const r = plan(p, 3)
    if (!r.ok) throw new Error(r.reason)
    const segs = r.plan.segments
    expect(segs.reduce((n, s) => n + s.frames, 0)).toBe(90)
    expect(segs[0]).toMatchObject({ kind: 'video', mediaId: 'med_s', sourceTimeUs: S(0.5) })
    expect(segs[0].kind === 'video' && segs[0].still).toBeFalsy()
    expect(segs[1]).toMatchObject({ kind: 'video', mediaId: 'med_s', still: true, sourceTimeUs: S(1) - 1 })
    expect(segs[segs.length - 1]).toMatchObject({ kind: 'video', mediaId: 'med_v', still: true, sourceTimeUs: S(3), frames: 30 })
    expect(segs.length).toBeLessThanOrEqual(4)
  })

  it('refuses what FFmpeg alone would not draw identically', () => {
    const reason = (edit: (p: Project, v: VideoClip) => void) => {
      const p = cuts()
      for (const c of Object.values(p.clips)) edit(p, c as VideoClip)
      const r = plan(p, 2)
      return r.ok ? null : r.reason
    }
    expect(reason(() => undefined)).toBeNull()
    expect(reason((_p, v) => void (v.speed = 2))).toBe('clip speed or reverse')
    expect(reason((_p, v) => void (v.reverse = true))).toBe('clip speed or reverse')
    expect(reason((_p, v) => void (v.visual.transform.scaleX = v.visual.transform.scaleY = 0.5))).toBe('video does not fill the canvas')
    expect(reason((_p, v) => void (v.visual.opacity = 0.5))).toBe('video opacity or blend mode')
    expect(reason((_p, v) => void (v.visual.transform.rotation = 10))).toBeTruthy()
    expect(
      reason((p) => {
        if (p.tracks.length > 2) return
        const top = addTrack(p, 'video')
        addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: top.id, start: 0 }) as VideoClip), duration: S(2) })
      })
    ).toBe('video above another layer (picture-in-picture)')
  })

  it('renders only the transition window and keeps the cuts around it on the fast path', () => {
    const p = cuts()
    const [a, b] = Object.values(p.clips).sort((x, y) => x.start - y.start)
    setTransition(p, a.id, b.id, 'iris', S(0.4)) // centered on the cut at 1 s: 0.8–1.2 s
    const t = addTrack(p, 'text')
    addClip(p, { ...createTextClip({ trackId: t.id, start: 0 }, { content: 'HOME 1 - 0 AWAY' }), duration: S(2) })
    const r = plan(p, 2)
    if (!r.ok) throw new Error(r.reason)
    expect(r.plan.segments.map((s) => [s.kind, s.startFrame, s.frames])).toEqual([
      ['video', 0, 24],
      ['render', 24, 12],
      ['video', 36, 24]
    ])
    expect(renderedFrames(r.plan)).toBe(12)
    // The incoming clip picks up where the transition's eased clock leaves it.
    const after = r.plan.segments[2] as DirectVideoSegment
    expect(after.mediaId).toBe('med_v')
    expect(after.sourceTimeUs).toBe(resolveFrame(p, frameOffsetUs(36, 30)).layers[0].sourceTime)
    // Rendered frames already contain the title: nothing is overlaid on them.
    expect(r.plan.overlays.map((g) => [g.startFrame, g.frames, g.renderFrame])).toEqual([
      [0, 24, 0],
      [24, 12, null],
      [36, 24, 36]
    ])
    expect(r.plan.overlays[0].key).toBe(r.plan.overlays[2].key)
  })

  it('renders short picture-in-picture or effect windows, but not most of the export', () => {
    const p = cuts()
    const top = addTrack(p, 'video')
    addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: top.id, start: S(0.5) }) as VideoClip), duration: S(0.5) })
    const r = plan(p, 2)
    if (!r.ok) throw new Error(r.reason)
    expect(r.plan.segments.map((s) => [s.kind, s.startFrame, s.frames])).toEqual([
      ['video', 0, 15],
      ['render', 15, 15],
      ['video', 30, 30]
    ])
    const most = planDirect(60, (i) => resolveFrame(p, frameOffsetUs(i, 30)), (i) => frameOffsetUs(i, 30), { maxRenderedShare: 0.2 })
    expect(most).toEqual({ ok: false, reason: 'video above another layer (picture-in-picture)' })
  })
})
