import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  createClipForMedia,
  createTextClip,
  gainAt,
  resolveAudio,
  resolveFrame,
  setTransition,
  sourceTimeAt,
  upsertKeyframe,
  type ImageClip,
  type VideoClip
} from '@core/index'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

describe('composition resolver', () => {
  it('orders layers bottom-to-top following track order', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const overlay = addTrack(p, 'video') // inserted at top
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: main, start: 0 }))
    const img = addClip(p, createClipForMedia(p.media.med_i, { trackId: overlay.id, start: 0 }))
    const f = resolveFrame(p, S(1))
    expect(f.layers.map((l) => l.clipId)).toEqual([v.id, img.id])
    p.tracks.find((t) => t.id === overlay.id)!.hidden = true
    expect(resolveFrame(p, S(1)).layers.map((l) => l.clipId)).toEqual([v.id])
  })

  it('computes fit/fill/stretch boxes and transforms', () => {
    const p = baseProject() // 1920x1080 canvas, image 1000x1000
    const img = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 })) as ImageClip
    const box = () => resolveFrame(p, 0).layers[0].box
    expect(box()).toMatchObject({ cx: 960, cy: 540, width: 1080, height: 1080 })
    img.visual.fit = 'fill'
    expect(box()).toMatchObject({ width: 1920, height: 1920 })
    img.visual.fit = 'stretch'
    expect(box()).toMatchObject({ width: 1920, height: 1080 })
    img.visual.fit = 'fit'
    img.visual.transform = { ...img.visual.transform, x: 0.25, scaleX: 0.5, scaleY: 0.5, rotation: 30 }
    expect(box()).toMatchObject({ cx: 480, width: 540, height: 540, rotation: 30 })
    img.visual.crop = { left: 0.5, top: 0, right: 0, bottom: 0 } // 500x1000 visible
    expect(box()).toMatchObject({ width: 270, height: 540 })
  })

  it('evaluates keyframed properties and maps source time with speed/reverse', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(2) })) as VideoClip
    upsertKeyframe(v.keyframes, 'visual.opacity', 0, 0)
    upsertKeyframe(v.keyframes, 'visual.opacity', S(2), 1)
    expect(resolveFrame(p, S(3)).layers[0].opacity).toBeCloseTo(0.5)
    expect(resolveFrame(p, S(3)).layers[0].sourceTime).toBe(S(1))
    v.speed = 2
    v.duration = S(5)
    expect(sourceTimeAt(v, S(3), p.media.med_v)).toBe(S(2))
    v.reverse = true
    expect(sourceTimeAt(v, S(3), p.media.med_v)).toBe(S(8))
    expect(resolveFrame(p, S(1)).layers).toHaveLength(0)
    v.enabled = false
    expect(resolveFrame(p, S(3)).layers).toHaveLength(0)
  })

  it('includes both clips during a transition with complementary styles', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    const b = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(10) }))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(2))
    const f = resolveFrame(p, S(10))
    expect(f.layers.map((l) => l.clipId)).toEqual([a.id, b.id])
    expect(f.layers[1].transition?.progress).toBeCloseTo(0.5)
    expect(f.layers[1].opacity).toBeCloseTo(0.5)
    // Neither clip freezes: the outgoing one eases out, the incoming one eases in.
    expect(f.layers[0].sourceTime).toBeCloseTo(S(9.75), -1)
    expect(f.layers[1].sourceTime).toBeCloseTo(S(0.25), -1)
    expect(f.layers[0].timeRate).toBeCloseTo(0.5)
    expect(f.layers[1].timeRate).toBeCloseTo(0.5)
    expect(resolveFrame(p, S(11) + 1).layers).toHaveLength(1)
  })

  it('keeps both clips moving through a transition, with no jump or freeze (spin, circle, ...)', () => {
    const p = baseProject()
    const a = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    const b = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(10) }))
    for (const type of ['spin', 'iris', 'cross-dissolve', 'push-left'] as const) {
      setTransition(p, a.id, b.id, type, S(1))
      const step = S(1 / 60)
      const at = (t: number) => {
        const ls = resolveFrame(p, t).layers
        return { a: ls.find((l) => l.clipId === a.id), b: ls.find((l) => l.clipId === b.id) }
      }
      let prev = at(S(9.5) - step)
      for (let t = S(9.5); t <= S(10.5) + step; t += step) {
        const cur = at(t)
        for (const k of ['a', 'b'] as const) {
          const was = prev[k]?.sourceTime
          const now = cur[k]?.sourceTime
          if (was == null || now == null) continue
          // Monotonic, never faster than real time (+1 frame of rounding), and only
          // standing still where the clip is fully hidden (window edges).
          expect(now).toBeGreaterThanOrEqual(was)
          expect(now - was).toBeLessThanOrEqual(step + 2)
          if (t > S(9.6) && t < S(10.4)) expect(now).toBeGreaterThan(was)
        }
        prev = cur
      }
      // Continuous at the window edges: 1x just outside, ~1x just inside.
      expect(at(S(9.5)).a?.timeRate).toBeCloseTo(1, 2)
      expect(at(S(10.5) - 1).b?.timeRate).toBeCloseTo(1, 2)
    }
  })

  it('positions text using a measure function', () => {
    const p = baseProject()
    const t = addTrack(p, 'text')
    addClip(p, createTextClip({ trackId: t.id, start: 0 }, { content: 'Hello' }))
    const f = resolveFrame(p, 0, { measureText: () => ({ width: 300, height: 80 }) })
    expect(f.layers[0]).toMatchObject({ type: 'text', box: { width: 300, height: 80, cx: 960, cy: 540 } })
  })

  it('resolves audio with mute/solo/detach and gain envelopes', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    const a = addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }))
    expect(resolveAudio(p).map((s) => s.clipId).sort()).toEqual([v.id, a.id].sort())
    p.tracks[1].solo = true
    expect(resolveAudio(p).map((s) => s.clipId)).toEqual([a.id])
    p.tracks[1].solo = false
    v.audioDetached = true
    expect(resolveAudio(p).map((s) => s.clipId)).toEqual([a.id])
    if (a.type !== 'audio') throw new Error()
    a.audio.fadeIn = S(2)
    a.audio.volume = 0.5
    p.settings.masterVolume = 0.5
    const [seg] = resolveAudio(p)
    expect(gainAt(seg, S(1))).toBeCloseTo(0.5 * 0.5 * 0.5)
    expect(gainAt(seg, S(5))).toBeCloseTo(0.25)
    upsertKeyframe(a.keyframes, 'audio.volume', 0, 1)
    upsertKeyframe(a.keyframes, 'audio.volume', S(10), 0)
    expect(gainAt(resolveAudio(p)[0], S(5))).toBeCloseTo(0.25)
    expect(gainAt(seg, S(31))).toBe(0)
  })
})
