import { describe, expect, it } from 'vitest'
import { addClip, addTrack, attachToTrack, createClipForMedia, createTextClip, detachFromTrack, resolveFrame, setClipTracking, type Project, type TrackingData, type VideoClip } from '@core/index'
import {
  addBlurRegion,
  blurRegionSpan,
  isBlurRegion,
  regionEffect,
  regionFromCorners,
  setBlurRegionStyle,
  strengthPath
} from '../../src/core/timeline/blurRegion'
import { addKeyframes } from '../../src/core/timeline/keyframeOps'
import { validateProject } from '../../src/core/model/validate'
import type { AdjustmentClip } from '../../src/core/model/types'
import { S, baseProject, videoTrack } from './fixtures'

function match(): { p: Project; a: string; title: string } {
  const p = baseProject()
  const a = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })).id
  const text = addTrack(p, 'text', 0)
  const title = addClip(p, createTextClip({ trackId: text.id, start: 0 }, { content: '15-0' })).id
  return { p, a, title }
}

describe('blur region', () => {
  it('covers the whole video when nothing is selected, else the selection', () => {
    const { p, a } = match()
    const end = p.clips[a].duration
    expect(blurRegionSpan(p, [], S(3))).toEqual({ start: 0, duration: end })
    expect(blurRegionSpan(p, [a], S(3))).toEqual({ start: 0, duration: end })
    expect(blurRegionSpan(baseProject(), [], S(3))).toEqual({ start: S(3), duration: S(5) })
  })

  it('is an adjustment layer above the footage with a rectangle mask and one Blur effect', () => {
    const { p, a } = match()
    const id = addBlurRegion(p, { start: 0, duration: p.clips[a].duration, region: regionFromCorners(0, 0, 0.25, 0.12) })
    const c = p.clips[id] as AdjustmentClip
    expect(isBlurRegion(c)).toBe(true)
    expect(c.name).toBe('Blur region')
    expect(c.visual.effects.map((e) => e.type)).toEqual(['gaussian-blur'])
    expect(c.visual.mask).toMatchObject({ shape: 'rectangle', centerX: 0.125, centerY: 0.06, width: 0.25, height: 0.12, invert: false })
    // Below the title track (titles stay sharp), above the footage.
    const ti = p.tracks.findIndex((t) => t.id === c.trackId)
    expect(p.tracks[ti].adjustment).toBe(true)
    expect(ti).toBe(1)
    expect(validateProject(p)).toEqual([])
    // Resolves as an adjustment layer covering the canvas, with the mask in canvas fractions.
    const L = resolveFrame(p, S(1)).layers.find((l) => l.clipId === id)!
    expect(L.type).toBe('adjustment')
    expect(L.box).toMatchObject({ cx: 960, cy: 540, width: 1920, height: 1080 })
    expect(L.effects[0].params.radius).toBeCloseTo(0.03)
    // A second region is numbered and goes on its own track (they overlap in time).
    const id2 = addBlurRegion(p, { start: 0, duration: S(1), style: 'pixelate' })
    expect(p.clips[id2].name).toBe('Blur region 2')
    expect((p.clips[id2] as AdjustmentClip).visual.effects[0].type).toBe('pixelate')
  })

  it('switches between blur and pixelate, dropping the old strength keyframes', () => {
    const { p } = match()
    const id = addBlurRegion(p, { start: 0, duration: S(2) })
    const c = () => p.clips[id] as AdjustmentClip
    const path = strengthPath(c())!
    addKeyframes(p, id, [path], 0)
    expect(c().keyframes[path]).toHaveLength(1)
    setBlurRegionStyle(p, id, 'pixelate')
    expect(c().blurRegion).toEqual({ style: 'pixelate' })
    expect(c().visual.effects.map((e) => e.type)).toEqual(['pixelate'])
    expect(c().keyframes[path]).toBeUndefined()
    expect(strengthPath(c())).toBe(`visual.effects.${regionEffect(c())!.id}.size`)
  })

  it('builds a region from a drag in any direction, clamped to the canvas', () => {
    expect(regionFromCorners(0.3, 0.4, 0.1, 0.2)).toEqual({ centerX: 0.2, centerY: 0.30000000000000004, width: 0.19999999999999998, height: 0.2 })
    const r = regionFromCorners(-0.2, 0.5, 0.1, 0.5)
    expect(r.centerX).toBeCloseTo(0.05)
    expect(r.width).toBeCloseTo(0.1)
    expect(r.height).toBe(0.01)
  })

  it('follows a motion track with its mask (not its box)', () => {
    const p = baseProject()
    const video = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    const samples = Array.from({ length: 301 }, (_, i) => ({ t: Math.round((i / 300) * S(10)), x: 0.1 + 0.8 * (i / 300), y: 0.5, w: 0.05, h: 0.05, confidence: 1 }))
    const data: TrackingData = { region: { x: 0.1, y: 0.5, w: 0.05, h: 0.05 }, startTime: 0, samples }
    setClipTracking(p, video.id, data)
    const id = addBlurRegion(p, { start: S(1), duration: S(4), region: { centerX: 0.2, centerY: 0.4, width: 0.1, height: 0.1 } })
    attachToTrack(p, id, video.id, { at: S(1) })
    const c = p.clips[id] as AdjustmentClip
    expect(c.trackingLink?.target).toBe('mask')
    expect(c.keyframes['visual.transform.x']).toBeUndefined()
    const at = (t: number) => resolveFrame(p, t).layers.find((l) => l.clipId === id)!
    expect(at(S(1)).mask.centerX).toBeCloseTo(0.2, 3)
    expect(at(S(3)).mask.centerX).toBeCloseTo(0.36, 2)
    expect(at(S(3)).mask.centerY).toBeCloseTo(0.4, 3)
    // The layer box stays on the canvas.
    expect(at(S(3)).box.cx).toBe(960)
    detachFromTrack(p, id)
    expect(c.keyframes['visual.mask.centerX']).toBeUndefined()
    expect(c.visual.mask.centerX).toBeCloseTo(0.2, 3)
  })
})
