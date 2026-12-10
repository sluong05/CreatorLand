import { describe, expect, it } from 'vitest'
import {
  addClip,
  clearSpeedCurve,
  createClipForMedia,
  curveInverse,
  curveMeanSpeed,
  curveProgress,
  instantSpeed,
  presetCurve,
  resolveAudio,
  setClipSpeed,
  setSpeedCurve,
  sourceTimeAt,
  speedSteps,
  splitClip,
  trimClipEnd,
  trimClipStart,
  validateProject,
  SPEED_PRESETS,
  type Project,
  type VideoClip
} from '@core/index'
import { S, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start = 0): VideoClip {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start })) as VideoClip
}

describe('speed curve math', () => {
  it('constant curve is identity', () => {
    const c = { preset: 'x', points: [{ u: 0, speed: 2 }, { u: 1, speed: 2 }] }
    expect(curveMeanSpeed(c)).toBeCloseTo(2, 6)
    for (const u of [0, 0.1, 0.5, 0.77, 1]) expect(curveProgress(c, u)).toBeCloseTo(u, 6)
  })
  it('progress is monotone and inverse round-trips for every preset', () => {
    for (const pr of SPEED_PRESETS) {
      const c = presetCurve(pr.id)
      let prev = -1
      for (let i = 0; i <= 200; i++) {
        const u = i / 200
        const f = curveProgress(c, u)
        expect(f).toBeGreaterThanOrEqual(prev)
        prev = f
        expect(curveInverse(c, f)).toBeCloseTo(u, 4)
      }
    }
  })
  it('jump cut (KF-015): monotone, exact ends, fast-slow-fast steps', () => {
    const c = presetCurve('jump-cut')
    expect(curveProgress(c, 0)).toBe(0)
    expect(curveProgress(c, 1)).toBeCloseTo(1, 9)
    const step = (a: number, b: number) => curveProgress(c, b) - curveProgress(c, a)
    expect(step(0.25, 0.35)).toBeLessThan(step(0.05, 0.15) / 4)
    expect(step(0.45, 0.55)).toBeGreaterThan(step(0.65, 0.75) * 4)
    expect(SPEED_PRESETS.some((pr) => pr.id === 'jump-cut' && pr.name === 'Jump cut')).toBe(true)
  })
  it('slow sections advance the source slowly', () => {
    const c = presetCurve('hero') // 0.25x between u=0.45..0.6
    const fast = curveProgress(c, 0.2) - curveProgress(c, 0.1)
    const slow = curveProgress(c, 0.55) - curveProgress(c, 0.45)
    expect(slow).toBeLessThan(fast / 3)
  })
})

describe('speed curve on clips', () => {
  it('applying keeps the source span, rescales duration, maps ends exactly', () => {
    const p = baseProject()
    const c = addVideo(p)
    const span = c.duration * c.speed
    setSpeedCurve(p, c.id, presetCurve('hero').points, 'hero')
    const cc = p.clips[c.id] as VideoClip
    expect(validateProject(p)).toEqual([])
    expect(cc.duration * cc.speed).toBeCloseTo(span, -1)
    expect(cc.duration).toBeGreaterThan(span) // hero slows down on average
    expect(sourceTimeAt(cc, cc.start, p.media.med_v)).toBe(0)
    expect(sourceTimeAt(cc, cc.start + cc.duration, p.media.med_v)).toBeGreaterThan(span - S(0.01))
    // Instantaneous speed equals the curve value.
    expect(instantSpeed(cc, cc.duration * 0.5)).toBeCloseTo(0.25, 2)
    expect(instantSpeed(cc, cc.duration * 0.05)).toBeCloseTo(1, 2)
  })
  it('reverse plays the ramp backwards in source', () => {
    const p = baseProject()
    const c = addVideo(p)
    c.reverse = true
    setSpeedCurve(p, c.id, presetCurve('ramp-up').points)
    const cc = p.clips[c.id] as VideoClip
    const m = p.media.med_v
    expect(sourceTimeAt(cc, 0, m)).toBe(m.duration - 1)
    expect(sourceTimeAt(cc, cc.duration, m)).toBeLessThan(S(0.01))
  })
  it('split keeps each half of the ramp continuous', () => {
    const p = baseProject()
    const c = addVideo(p)
    setSpeedCurve(p, c.id, presetCurve('bullet').points)
    const before = p.clips[c.id] as VideoClip
    const m = p.media.med_v
    const probe = [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => Math.round(before.duration * f))
    const want = probe.map((t) => sourceTimeAt(before, t, m))
    const cut = Math.round(before.duration * 0.4)
    const [l, r] = splitClip(p, c.id, cut)!
    expect(validateProject(p)).toEqual([])
    probe.forEach((t, i) => {
      const clip = (t < cut ? p.clips[l] : p.clips[r]) as VideoClip
      expect(Math.abs(sourceTimeAt(clip, t, m) - want[i])).toBeLessThan(S(0.02))
    })
  })
  it('trimming a ramped clip keeps the frames under the playhead', () => {
    const p = baseProject()
    const c = addVideo(p)
    setSpeedCurve(p, c.id, presetCurve('montage').points)
    const m = p.media.med_v
    const before = { ...(p.clips[c.id] as VideoClip) }
    const t = Math.round(before.duration * 0.6)
    const want = sourceTimeAt(before, t, m)
    trimClipStart(p, c.id, Math.round(before.duration * 0.25))
    trimClipEnd(p, c.id, Math.round(before.duration * 0.8))
    const after = p.clips[c.id] as VideoClip
    expect(validateProject(p)).toEqual([])
    expect(Math.abs(sourceTimeAt(after, t, m) - want)).toBeLessThan(S(0.02))
    // Can't extend past the ramp.
    trimClipEnd(p, c.id, before.duration * 2)
    expect((p.clips[c.id] as VideoClip).duration).toBe(after.duration)
  })
  it('constant speed and clear remove the curve', () => {
    const p = baseProject()
    const c = addVideo(p)
    setSpeedCurve(p, c.id, presetCurve('flash-in').points)
    clearSpeedCurve(p, c.id)
    expect((p.clips[c.id] as VideoClip).speedCurve).toBeNull()
    expect((p.clips[c.id] as VideoClip).speed).toBeCloseTo(1, 3)
    setSpeedCurve(p, c.id, presetCurve('flash-in').points)
    setClipSpeed(p, c.id, 2)
    expect((p.clips[c.id] as VideoClip).speedCurve).toBeNull()
    expect(validateProject(p)).toEqual([])
  })
  it('refuses to overlap the next clip', () => {
    const p = baseProject()
    const a = addVideo(p, 0)
    addVideo(p, a.duration)
    expect(() => setSpeedCurve(p, a.id, presetCurve('hero').points)).toThrow(/room/)
  })
  it('audio steps tile the source span', () => {
    const p = baseProject()
    const c = addVideo(p)
    setSpeedCurve(p, c.id, presetCurve('pulse').points)
    const cc = p.clips[c.id] as VideoClip
    const steps = speedSteps(cc)
    expect(steps[0].srcStart).toBe(0)
    expect(steps.at(-1)!.srcEnd).toBeCloseTo(cc.duration * cc.speed, 0)
    for (let i = 1; i < steps.length; i++) expect(steps[i].srcStart).toBe(steps[i - 1].srcEnd)
    expect(resolveAudio(p)[0].clip.speedCurve).toBeTruthy()
  })
})
