/** MK-012: non-destructive background removal on clips. */
import { describe, expect, it } from 'vitest'
import { addClip, createImageClip, createVideoClip } from '@core/index'
import type { VisualClip } from '@core/model/types'
import { resolveFrame } from '@core/composition/resolve'
import { migrateProject } from '@core/model/migrations'
import { CUTOUT_HANDLE, CUTOUT_WHOLE_MAX, cutoutCoversClip, cutoutSpanFor } from '@core/ai/cutout'
import { plainBaseProblem } from '@core/export/directPlan'
import { S, baseProject, videoMedia, videoTrack } from './fixtures'

describe('clip cutout (MK-012)', () => {
  it('renders the cutout file where it covers the source, the original elsewhere or when off; media untouched', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    const c = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: 0 }), sourceIn: S(2), duration: S(4) }) as VisualClip
    c.visual.cutout = { enabled: true, subject: 'people', path: '/gen/cut.webm', startUs: S(1), endUs: S(5) }
    let L = resolveFrame(p, S(1)).layers[0]
    expect(L.mediaId).toBe('med_v')
    expect(L.variant).toEqual({ path: '/gen/cut.webm', offset: S(1) })
    expect(L.sourceTime).toBe(S(3) - S(1)) // source 3 s on the cutout's axis
    // Past the covered span (source 5.5 s): the original.
    L = resolveFrame(p, S(3.5)).layers[0]
    expect(L.variant).toBeUndefined()
    expect(L.sourceTime).toBe(S(5.5))
    // Switched off: original everywhere, the render is kept.
    c.visual.cutout.enabled = false
    expect(resolveFrame(p, S(1)).layers[0].variant).toBeUndefined()
    // File missing (no path): original.
    c.visual.cutout = { enabled: true, subject: 'people', startUs: 0, endUs: S(10) }
    expect(resolveFrame(p, S(1)).layers[0].variant).toBeUndefined()
    expect((p.clips[c.id] as VisualClip & { mediaId: string }).mediaId).toBe('med_v')
  })

  it('photos draw the cutout PNG while on', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    const c = addClip(p, { ...createImageClip(p.media.med_i, { trackId: vt, start: 0 }), duration: S(3) }) as VisualClip
    c.visual.cutout = { enabled: true, subject: 'object', path: '/gen/cut.png', startUs: 0, endUs: 0 }
    expect(resolveFrame(p, S(1)).layers[0].variant).toEqual({ path: '/gen/cut.png', offset: 0 })
    c.visual.cutout.enabled = false
    expect(resolveFrame(p, S(1)).layers[0].variant).toBeUndefined()
  })

  it('cuts out short videos whole and long ones with 10 s handles; tells when a trim leaves the render', () => {
    const short = videoMedia('s', 60)
    const clip = { type: 'video', duration: S(4), sourceIn: S(20), speed: 1 }
    expect(cutoutSpanFor(clip, short)).toEqual({ start: 0, duration: S(60) })
    const long = videoMedia('l', 600)
    expect(cutoutSpanFor(clip, long)).toEqual({ start: S(20) - CUTOUT_HANDLE, duration: S(4) + 2 * CUTOUT_HANDLE })
    expect(cutoutSpanFor({ ...clip, sourceIn: S(2) }, long).start).toBe(0)
    expect(cutoutSpanFor({ ...clip, speed: 2 }, long).duration).toBe(S(8) + 2 * CUTOUT_HANDLE)
    expect(CUTOUT_WHOLE_MAX).toBe(S(180))
    const cut = { startUs: S(10), endUs: S(34) }
    expect(cutoutCoversClip(cut, clip, long)).toBe(true)
    expect(cutoutCoversClip(cut, { ...clip, duration: S(20) }, long)).toBe(false)
    expect(cutoutCoversClip(cut, { ...clip, sourceIn: S(5) }, long)).toBe(false)
  })

  it('persists through a save/open round trip; malformed cutouts are dropped', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    const a = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: 0 }), duration: S(2) }) as VisualClip
    const b = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: S(2) }), duration: S(2) }) as VisualClip
    a.visual.cutout = { enabled: false, subject: 'people', path: '/gen/a.webm', startUs: 0, endUs: S(10), width: 1920, height: 1080 }
    ;(b.visual as unknown as Record<string, unknown>).cutout = { enabled: 'yes' }
    const back = migrateProject(JSON.parse(JSON.stringify(p)))
    expect((back.clips[a.id] as VisualClip).visual.cutout).toEqual(a.visual.cutout)
    expect((back.clips[b.id] as VisualClip).visual.cutout).toBeUndefined()
  })

  it('the fast export path leaves cut-out clips to the renderer', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    const c = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: 0 }), duration: S(2) }) as VisualClip
    c.visual.cutout = { enabled: true, subject: 'people', path: '/gen/a.webm', startUs: 0, endUs: S(10) }
    const f = resolveFrame(p, S(1))
    expect(plainBaseProblem(f.layers[0], f)).toMatch(/background removal/)
  })
})
