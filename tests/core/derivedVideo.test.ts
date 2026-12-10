import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveFrame, type VideoClip } from '@core/index'
import { setClipSpeed } from '@core/timeline/operations'
import { setSpeedCurve } from '@core/speed/speedOps'
import { addDerived, clipDerivedVideo, derivedKey, derivedRequestFor, findDerived, flowFpsFor, missingDerived } from '@core/media/derivedVideo'
import { videoRequests } from '@core/playback/videoSync'
import { plainBaseProblem } from '@core/export/directPlan'
import { S, baseProject, videoTrack } from './fixtures'

function setup(speed = 1) {
  const p = baseProject()
  p.settings.fps = 30
  const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
  if (speed !== 1) setClipSpeed(p, v.id, speed)
  return { p, id: v.id, clip: () => p.clips[v.id] as VideoClip }
}

describe('derived video requests', () => {
  it('needs nothing for a plain clip', () => {
    const { p, clip } = setup(0.25)
    expect(derivedRequestFor(p, clip())).toBeNull()
    clip().slowMo = 'blend'
    expect(derivedRequestFor(p, clip())).toBeNull()
    expect(missingDerived(p)).toEqual([])
  })

  it('asks for an interpolated render at project fps ÷ speed over the clip span', () => {
    const { p, clip } = setup(0.25)
    clip().slowMo = 'flow'
    clip().sourceIn = S(2)
    clip().duration = S(4)
    const req = derivedRequestFor(p, clip())!
    expect(req.spec).toEqual({ flowFps: 120 })
    expect(req.startUs).toBe(S(2))
    // 4 s of timeline at 0.25× reads 1 s of source; one extra source frame.
    expect(req.endUs).toBe(Math.round(S(2) + clip().duration * 0.25 + 1e6 / 30))
    expect(missingDerived(p)).toHaveLength(1)
  })

  it('flow fps: none at ≥ 1× or when the source already has enough frames, capped at 240', () => {
    expect(flowFpsFor({ speed: 1, duration: S(1) }, 30, 30)).toBeNull()
    expect(flowFpsFor({ speed: 0.5, duration: S(1) }, 30, 120)).toBeNull()
    expect(flowFpsFor({ speed: 0.5, duration: S(1) }, 30, 30)).toBe(60)
    expect(flowFpsFor({ speed: 0.1, duration: S(1) }, 60, 30)).toBe(240)
    expect(flowFpsFor({ speed: 0.5, duration: S(1) }, 29.97, 29.97)).toBe(59.94)
  })

  it('uses the slowest part of a speed curve', () => {
    const { p, id, clip } = setup()
    setSpeedCurve(p, id, [
      { u: 0, speed: 1 },
      { u: 0.5, speed: 0.2 },
      { u: 1, speed: 1 }
    ])
    clip().slowMo = 'flow'
    const req = derivedRequestFor(p, clip())!
    expect(req.spec.flowFps!).toBeGreaterThan(100)
  })

  it('noise reduction spans are widened to whole seconds; freeze frames need no flow', () => {
    const { p, clip } = setup()
    clip().noiseReduction = 'medium'
    clip().sourceIn = 1_500_000
    clip().duration = 2_000_000
    const req = derivedRequestFor(p, clip())!
    expect(req.spec).toEqual({ denoise: 'medium' })
    expect(req.startUs).toBe(1_000_000)
    expect(req.endUs).toBe(4_000_000)
    clip().freezeFrame = true
    clip().slowMo = 'flow'
    expect(derivedRequestFor(p, clip())!.spec).toEqual({ denoise: 'medium' })
  })

  it('finds a covering render with the same settings only', () => {
    const { p, clip } = setup(0.5)
    clip().slowMo = 'flow'
    const req = derivedRequestFor(p, clip())!
    const m = p.media.med_v
    expect(findDerived(m, req)).toBeNull()
    m.derived = addDerived(m.derived, { path: '/c/a.mp4', startUs: req.startUs, endUs: req.endUs, flowFps: 30 })
    expect(findDerived(m, req)).toBeNull()
    m.derived = addDerived(m.derived, { path: '/c/b.mp4', startUs: req.startUs, endUs: req.endUs, flowFps: req.spec.flowFps })
    expect(findDerived(m, req)?.path).toBe('/c/b.mp4')
    // Trimming the clip shorter reuses it.
    clip().duration = clip().duration / 2
    expect(clipDerivedVideo(p, clip())?.path).toBe('/c/b.mp4')
    // Noise reduction on top is another render.
    clip().noiseReduction = 'low'
    expect(clipDerivedVideo(p, clip())).toBeNull()
    expect(derivedKey(req)).toMatch(/^[0-9a-f]{16}$/)
    // Same spec+span replaces the old entry.
    m.derived = addDerived(m.derived, { path: '/c/b2.mp4', startUs: req.startUs, endUs: req.endUs, flowFps: req.spec.flowFps })
    expect(m.derived.filter((d) => d.flowFps === req.spec.flowFps)).toHaveLength(1)
  })
})

describe('deflicker requests (VE-030)', () => {
  it('asks for a deflicker render (whole-second span), keys it apart, and plays it once ready', () => {
    const { p, clip } = setup()
    clip().deflicker = 'medium'
    clip().sourceIn = 1_500_000
    clip().duration = 2_000_000
    const req = derivedRequestFor(p, clip())!
    expect(req.spec).toEqual({ deflicker: 'medium' })
    expect([req.startUs, req.endUs]).toEqual([1_000_000, 4_000_000])
    expect(missingDerived(p)).toHaveLength(1)
    // Keys: deflicker changes the key; requests without it keep their old key.
    const plain = { spec: { denoise: 'low' as const }, startUs: 0, endUs: 1 }
    expect(derivedKey({ ...plain, spec: { ...plain.spec, deflicker: 'low' } })).not.toBe(derivedKey(plain))
    const m = p.media.med_v
    m.derived = addDerived(m.derived, { path: '/c/dn.mp4', startUs: 0, endUs: 10_000_000, denoise: 'medium' })
    expect(clipDerivedVideo(p, clip())).toBeNull()
    m.derived = addDerived(m.derived, { path: '/c/df.mp4', startUs: 0, endUs: 10_000_000, deflicker: 'medium' })
    expect(clipDerivedVideo(p, clip())?.path).toBe('/c/df.mp4')
    expect(missingDerived(p)).toHaveLength(0)
    const L = resolveFrame(p, S(0.5)).layers[0]
    expect(L.variant?.path).toBe('/c/df.mp4')
    // Combined with noise reduction: one file with both.
    clip().noiseReduction = 'low'
    expect(derivedRequestFor(p, clip())!.spec).toEqual({ deflicker: 'medium', denoise: 'low' })
    expect(clipDerivedVideo(p, clip())).toBeNull()
    // A freeze frame has nothing to deflicker.
    delete clip().noiseReduction
    clip().freezeFrame = true
    expect(derivedRequestFor(p, clip())).toBeNull()
  })
})

describe('resolve with a derived render', () => {
  it('flow: blends until the render is ready, then decodes the render with no blending', () => {
    const { p, clip } = setup(0.25)
    clip().slowMo = 'flow'
    clip().sourceIn = S(2)
    clip().duration = S(4)
    const at = S(1) + 10_000
    // Not ready: frame blending fallback.
    const before = resolveFrame(p, at).layers[0]
    expect(before.frameMix?.length).toBe(2)
    expect(before.variant).toBeUndefined()
    const req = derivedRequestFor(p, clip())!
    p.media.med_v.derived = [{ path: '/cache/derived/x.mp4', startUs: req.startUs - 10_000, endUs: req.endUs, flowFps: 120 }]
    const L = resolveFrame(p, at).layers[0]
    expect(L.frameMix).toBeUndefined()
    expect(L.variant).toEqual({ path: '/cache/derived/x.mp4', offset: req.startUs - 10_000, fps: 120 })
    // Source time S(2) + (1 s + 10 ms) × 0.25, on the render's own time axis.
    expect(L.sourceTime).toBe(S(2) + Math.round((S(1) + 10_000) * 0.25) - (req.startUs - 10_000))
    // The decoder request follows the render; the FFmpeg fast path leaves it to the app renderer.
    const r = videoRequests(p, resolveFrame(p, at), at)[0]
    expect(r.variant?.path).toBe('/cache/derived/x.mp4')
    expect(r.sourceTime).toBe(L.sourceTime)
    expect(plainBaseProblem(L, resolveFrame(p, at))).toMatch(/noise reduction|optical/)
  })

  it('noise reduction: shifts time onto the render and turning it off restores the original', () => {
    const { p, clip } = setup()
    clip().noiseReduction = 'high'
    clip().sourceIn = 2_300_000
    const req = derivedRequestFor(p, clip())!
    p.media.med_v.derived = [{ path: '/cache/derived/d.mp4', startUs: 1_990_000, endUs: req.endUs, denoise: 'high' }]
    const at = S(0.5)
    const L = resolveFrame(p, at).layers[0]
    expect(L.variant?.path).toBe('/cache/derived/d.mp4')
    expect(L.sourceTime).toBe(2_800_000 - 1_990_000)
    delete clip().noiseReduction
    const O = resolveFrame(p, at).layers[0]
    expect(O.variant).toBeUndefined()
    expect(O.sourceTime).toBe(2_800_000)
  })

  it('pre-rolls upcoming clips from their render', () => {
    const { p, clip } = setup()
    clip().start = S(2)
    clip().noiseReduction = 'low'
    const req = derivedRequestFor(p, clip())!
    p.media.med_v.derived = [{ path: '/cache/derived/u.mp4', startUs: req.startUs, endUs: req.endUs, denoise: 'low' }]
    const reqs = videoRequests(p, resolveFrame(p, S(1)), S(1), S(1.5))
    expect(reqs[0].upcoming).toBe(true)
    expect(reqs[0].variant?.path).toBe('/cache/derived/u.mp4')
    expect(reqs[0].sourceTime).toBe(0)
  })
})
