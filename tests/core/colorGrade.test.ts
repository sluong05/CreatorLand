import { describe, expect, it } from 'vitest'
import {
  applyGradePixel,
  bakeCurveLut,
  createColorGrade,
  gradeIsNeutral,
  gradeUniforms,
  makeCurve,
  normalizeCurve,
  wheelCoefficients
} from '../../src/core/effects/colorGrade'
import { resolveFrame } from '../../src/core/composition/resolve'
import { plainBaseProblem } from '../../src/core/export/directPlan'
import { upsertKeyframe } from '../../src/core/model/keyframes'
import { toggleKeyframes } from '../../src/core/timeline/keyframeOps'
import { createVideoClip } from '../../src/core/model/factories'
import { baseProject, videoTrack } from './fixtures'

const px = (g: ReturnType<typeof gradeUniforms>, rgb: number[]) => {
  const o = [...rgb]
  applyGradePixel(g!, o)
  return o
}
const hueOf = ([r, g, b]: number[]) => {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const c = mx - mn
  let h = mx === r ? (g - b) / c + (g < b ? 6 : 0) : mx === g ? (b - r) / c + 2 : (r - g) / c + 4
  return h * 60
}
const sat = ([r, g, b]: number[]) => Math.max(r, g, b) - Math.min(r, g, b)

describe('color grade', () => {
  it('a fresh grade is neutral and produces no uniforms', () => {
    const g = createColorGrade()
    expect(gradeIsNeutral(g)).toBe(true)
    expect(gradeIsNeutral(undefined)).toBe(true)
    expect(gradeUniforms(g)).toBeNull()
  })

  it('curves: identity, monotone, no overshoot, endpoints extended', () => {
    const id = makeCurve(undefined)
    expect(id(0.3)).toBeCloseTo(0.3)
    const s = makeCurve([
      { x: 0, y: 0 },
      { x: 0.25, y: 0.15 },
      { x: 0.75, y: 0.85 },
      { x: 1, y: 1 }
    ])
    let prev = -1
    for (let i = 0; i <= 100; i++) {
      const v = s(i / 100)
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(1)
      prev = v
    }
    expect(s(0.25)).toBeCloseTo(0.15)
    expect(s(0.1)).toBeLessThan(0.1) // S-curve darkens shadows
    expect(normalizeCurve([{ x: 0.5, y: 0.7 }])).toEqual([
      { x: 0, y: 0.7 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 0.7 }
    ])
  })

  it('curves: master then channel, baked LUT matches the curve', () => {
    const g = createColorGrade()
    g.curves.master = [
      { x: 0, y: 0.2 },
      { x: 1, y: 1 }
    ]
    g.curves.red = [
      { x: 0, y: 0 },
      { x: 1, y: 0.5 }
    ]
    const u = gradeUniforms(g)!
    expect(u.curves).not.toBeNull()
    expect(u.wheels).toBeNull()
    expect(u.hsl).toBeNull()
    const o = px(u, [0, 0, 0])
    expect(o[0]).toBeCloseTo(0.1, 2) // red(master(0)) = red(0.2) = 0.1
    expect(o[1]).toBeCloseTo(0.2, 2)
    expect(bakeCurveLut(g.curves).data).toBe(bakeCurveLut(g.curves).data) // cached
  })

  it('HSL: boosting blue saturation leaves reds and greys alone', () => {
    const g = createColorGrade()
    g.hsl.blue.saturation = 1
    const u = gradeUniforms(g)!
    const blue = [0.3, 0.4, 0.6]
    const out = px(u, blue)
    expect(sat(out)).toBeGreaterThan(sat(blue) * 1.5)
    expect(Math.abs(hueOf(out) - hueOf(blue))).toBeLessThan(1)
    const red = [0.7, 0.2, 0.2]
    px(u, red).forEach((v, i) => expect(v).toBeCloseTo(red[i], 5))
    const grey = [0.5, 0.5, 0.5]
    px(u, grey).forEach((v, i) => expect(v).toBeCloseTo(grey[i], 5))
  })

  it('HSL: hue shift moves hue up to 30°, lightness brightens', () => {
    const g = createColorGrade()
    g.hsl.green.hue = 1
    g.hsl.green.lightness = 1
    const u = gradeUniforms(g)!
    const green = [0.2, 0.8, 0.2] // hue 120
    const out = px(u, green)
    expect(hueOf(out)).toBeCloseTo(150, 0)
    expect(Math.max(...out) + Math.min(...out)).toBeGreaterThan(1.0) // L went up from 0.5
  })

  it('wheels: neutral at 0, gain luma brightens, lift tint shifts shadows toward the hue', () => {
    const g = createColorGrade()
    g.wheels.gain.luma = 0.5
    let u = gradeUniforms(g)!
    expect(px(u, [0.4, 0.4, 0.4])[0]).toBeCloseTo(0.5, 5)
    const g2 = createColorGrade()
    g2.wheels.lift = { x: Math.cos((240 * Math.PI) / 180), y: Math.sin((240 * Math.PI) / 180), luma: 0 } // blue
    u = gradeUniforms(g2)!
    const dark = px(u, [0.1, 0.1, 0.1])
    expect(dark[2]).toBeGreaterThan(0.15)
    expect(dark[0]).toBeLessThan(0.1)
    const bright = px(u, [0.95, 0.95, 0.95])
    expect(Math.abs(bright[2] - bright[0])).toBeLessThan(Math.abs(dark[2] - dark[0]))
    const c = wheelCoefficients(createColorGrade())
    expect(c.lift).toEqual([0, 0, 0])
    expect(c.gain).toEqual([1, 1, 1])
    expect(c.gammaExp).toEqual([1, 1, 1])
  })
})

describe('color grade in the resolver', () => {
  const setup = () => {
    const p = baseProject()
    const c = createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: 0 })
    c.duration = 4_000_000
    p.clips[c.id] = c
    return { p, c }
  }
  it('older projects without color resolve to null; keyframed HSL animates', () => {
    const { p, c } = setup()
    expect(resolveFrame(p, 1_000_000).layers[0].color).toBeNull() // new clips: neutral grade
    delete c.visual.color // as saved before the color tools existed
    expect(resolveFrame(p, 1_000_000).layers[0].color).toBeNull()
    upsertKeyframe(c.keyframes, 'visual.color.hsl.blue.saturation', 0, 0, 'linear')
    upsertKeyframe(c.keyframes, 'visual.color.hsl.blue.saturation', 2_000_000, 1, 'linear')
    expect(resolveFrame(p, 0).layers[0].color).toBeNull()
    const L = resolveFrame(p, 1_000_000).layers[0]
    expect(L.color!.hsl.blue.saturation).toBeCloseTo(0.5)
    expect(plainBaseProblem(L, resolveFrame(p, 1_000_000))).toMatch(/color grade/)
  })
  it('the keyframe diamond works on clips saved before the color tools', () => {
    const { p, c } = setup()
    delete c.visual.color
    expect(toggleKeyframes(p, c.id, ['visual.color.wheels.gain.x', 'visual.color.wheels.gain.y'], 0)).toBe(true)
    expect(c.visual.color).toBeDefined()
    expect(c.keyframes['visual.color.wheels.gain.x']).toHaveLength(1)
  })
  it('static curves survive and are passed through', () => {
    const { p, c } = setup()
    c.visual.color = createColorGrade()
    c.visual.color.curves.master = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.7 },
      { x: 1, y: 1 }
    ]
    const L = resolveFrame(p, 1_000_000).layers[0]
    expect(L.color!.curves.master).toHaveLength(3)
    // JSON round trip (.cland is JSON)
    const back = JSON.parse(JSON.stringify(p))
    expect(back.clips[c.id].visual.color.curves.master[1]).toEqual({ x: 0.5, y: 0.7 })
  })
})
