import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveAudio, resolveFrame, setTransition, type Project, type VideoClip } from '@core/index'
import { transitionClock, videoHandle, videoSourceTimeAt, transitionWindow } from '@core/composition/resolve'
import { planDirect, type DirectVideoSegment } from '../../src/core/export/directPlan'
import { frameOffsetUs } from '../../src/shared/export'
import { S, baseProject, videoTrack } from './fixtures'

/** Two clips of the 10 s med_v cut at 4 s; `aIn` / `bIn` = their source in points. */
function twoClips(aIn: number, bIn: number, extra: Partial<VideoClip> = {}): { p: Project; a: VideoClip; b: VideoClip } {
  const p = baseProject()
  const a = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }) as VideoClip), duration: S(4), sourceIn: aIn, ...extra }) as VideoClip
  const b = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(4) }) as VideoClip), duration: S(2), sourceIn: bIn, ...extra }) as VideoClip
  return { p, a, b }
}

function layerSource(p: Project, id: string, t: number): number | undefined {
  return resolveFrame(p, t).layers.find((l) => l.clipId === id)?.sourceTime
}

describe('transition handles (TR-014 / AU-006)', () => {
  it('plays both pictures at 1x into the footage beyond the cut', () => {
    const { p, a, b } = twoClips(S(1), S(5))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1)) // 3.5 .. 4.5 s
    for (let t = S(3.5); t < S(4.5); t += S(0.05)) {
      expect(layerSource(p, a.id, t)).toBe(S(1) + t) // past its out point (5 s) after the cut
      expect(layerSource(p, b.id, t)).toBe(S(5) + (t - S(4))) // before its in point before the cut
    }
    for (const l of resolveFrame(p, S(4)).layers) expect(l.timeRate).toBe(1)
  })

  it('keeps picture and sound on the same source time through the whole window', () => {
    const { p, a, b } = twoClips(S(1), S(5))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const segs = resolveAudio(p)
    for (let t = S(3.5); t < S(4.5); t += S(0.01)) {
      for (const c of [a, b]) {
        const seg = segs.find((s) => s.clipId === c.id)!
        expect(t >= seg.start && t < seg.start + seg.duration).toBe(true)
        const audioSrc = seg.sourceIn + (t - seg.start) * seg.speed
        expect(Math.abs(layerSource(p, c.id, t)! - audioSrc)).toBeLessThanOrEqual(1)
      }
    }
  })

  it('counts speed: handles are in timeline time, footage advances at the clip speed', () => {
    const { p, a, b } = twoClips(S(0), S(6), { speed: 0.5 } as Partial<VideoClip>) // a uses 0..2 s of source
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    expect(layerSource(p, a.id, S(4.25))).toBe(S(4.25) * 0.5)
    expect(layerSource(p, b.id, S(3.75))).toBe(S(6) - S(0.25) * 0.5)
  })

  it('falls back to the eased clock with no footage beyond the cut', () => {
    // a ends at the media end, b starts at the media start.
    const { p, a, b } = twoClips(S(6), 0)
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    expect(videoHandle(p, a, true)).toBe(0)
    expect(videoHandle(p, b, false)).toBe(0)
    const f = resolveFrame(p, S(4))
    for (const l of f.layers) expect(l.timeRate).toBeCloseTo(0.5, 3)
    expect(layerSource(p, a.id, S(4.49))!).toBeLessThanOrEqual(S(10) - 1)
    expect(layerSource(p, b.id, S(3.5))).toBe(0)
  })

  it('reverse, freeze-frame and non-adjacent clips use no handles', () => {
    const { p, a, b } = twoClips(S(1), S(5), { reverse: true } as Partial<VideoClip>)
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    expect(videoHandle(p, a, true)).toBe(0)
    const w = transitionWindow(Object.values(p.transitions)[0], p)!
    expect(videoHandle(p, { ...b, reverse: false }, false, { ...w, cut: w.cut + S(1) })).toBe(0)
    for (const l of resolveFrame(p, S(4)).layers) expect(l.timeRate).toBeLessThan(1)
  })

  it('with a partial handle plays 1x as long as footage lasts, then eases to a stop on the last frame', () => {
    const clip = { start: 0, duration: S(4) }
    const w = { start: S(3.5), end: S(4.5), cut: S(4) }
    const h = S(0.2) // 0.2 s of footage after the cut
    let prev = -1
    let prevRate = 1
    for (let t = w.start; t <= w.end; t += S(0.01)) {
      const c = transitionClock(clip, t, 'from', w, h)
      const src = c.source ?? c.local
      expect(src).toBeGreaterThanOrEqual(prev)
      expect(src).toBeLessThanOrEqual(S(4) - 1 + h)
      expect(c.local).toBeLessThanOrEqual(S(4) - 1)
      expect(Math.abs(c.rate - prevRate)).toBeLessThan(0.05) // continuous
      if (t <= S(3.9)) expect(c.rate).toBe(1)
      prev = src
      prevRate = c.rate
    }
    const end = transitionClock(clip, w.end, 'from', w, h)
    expect(end.rate).toBeCloseTo(0, 3)
    expect(Math.abs((end.source ?? end.local) - (S(4) + h))).toBeLessThanOrEqual(1)
    // Mirrored for the incoming clip.
    const inc = { start: S(4), duration: S(2) }
    const s0 = transitionClock(inc, w.start, 'to', w, h)
    expect(s0.rate).toBeCloseTo(0, 3)
    expect(s0.source).toBe(-h)
    expect(transitionClock(inc, S(4.2), 'to', w, h)).toMatchObject({ local: S(0.2), rate: 1 })
  })

  it('preview pre-roll and motion-blur lookups use the handle source time', () => {
    const { p, a, b } = twoClips(S(1), S(5))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    expect(videoSourceTimeAt(p, b, S(3.5))).toBe(S(4.5))
    expect(videoSourceTimeAt(p, a, S(4.4))).toBe(S(5.4))
    expect(videoSourceTimeAt(p, a, S(2))).toBe(S(3))
  })

  it('direct export: the rendered transition window and the cuts around it continue at 1x', () => {
    const { p, a, b } = twoClips(S(1), S(5))
    setTransition(p, a.id, b.id, 'cross-dissolve', S(0.4)) // 3.8 .. 4.2 s
    const fps = p.settings.fps
    const n = Math.round(6 * fps)
    const at = (i: number) => frameOffsetUs(i, fps)
    const r = planDirect(n, (i) => resolveFrame(p, at(i)), at)
    if (!r.ok) throw new Error(r.reason)
    const kinds = r.plan.segments.map((s) => s.kind)
    expect(kinds).toEqual(['video', 'render', 'video'])
    const render = r.plan.segments[1]
    // Every rendered frame shows the incoming clip at its 1x source time (handle footage before the cut).
    for (let i = render.startFrame; i < render.startFrame + render.frames; i++) {
      expect(layerSource(p, b.id, at(i))).toBe(S(5) + at(i) - S(4))
    }
    const after = r.plan.segments[2] as DirectVideoSegment
    expect(after.sourceTimeUs).toBe(S(5) + at(after.startFrame) - S(4))
  })
})
