import { describe, expect, it } from 'vitest'
import { adjustPixel, adjustValues } from '../../src/core/effects/adjust'
import { migrateProject } from '../../src/core/model/migrations'
import { createColorAdjustments } from '../../src/core/model/factories'
import { ADJUSTMENTS } from '../../src/core/animation/properties'
import { plainBaseProblem } from '../../src/core/export/directPlan'
import { resolveFrame } from '../../src/core/composition/resolve'
import { createVideoClip } from '../../src/core/model/factories'
import { baseProject, videoTrack } from './fixtures'

const run = (a: Partial<ReturnType<typeof adjustValues>>, rgb: number[]) => {
  const o = [...rgb]
  adjustPixel({ ...adjustValues(null), ...a }, o)
  return o
}
const hsvSat = ([r, g, b]: number[]) => {
  const mx = Math.max(r, g, b)
  return mx > 0 ? (mx - Math.min(r, g, b)) / mx : 0
}
const luma = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

describe('Adjust: vibrance / whites / blacks (CO-002, CO-003)', () => {
  it('neutral values leave pixels unchanged', () => {
    for (const p of [[0, 0, 0], [0.2, 0.5, 0.9], [1, 1, 1]]) expect(run({}, p).map((v, i) => Math.abs(v - p[i]) < 1e-12)).toEqual([true, true, true])
  })

  it('vibrance +50% boosts a muted colour more than a saturated one', () => {
    const muted = [0.5, 0.45, 0.4]
    const vivid = [0.9, 0.1, 0.1]
    const dm = hsvSat(run({ vibrance: 0.5 }, muted)) - hsvSat(muted)
    const dv = hsvSat(run({ vibrance: 0.5 }, vivid)) - hsvSat(vivid)
    expect(dm).toBeGreaterThan(0)
    expect(dm).toBeGreaterThan(dv * 3)
    // Luma is preserved by the saturation mix.
    expect(Math.abs(luma(run({ vibrance: 0.5 }, muted)) - luma(muted))).toBeLessThan(1e-9)
    // Negative vibrance mutes.
    expect(hsvSat(run({ vibrance: -1 }, muted))).toBeLessThan(hsvSat(muted) * 0.3)
  })

  it('blacks -50% maps luma 0.1 below 0.07 and leaves 0.5 within 0.01', () => {
    expect(luma(run({ blacks: -0.5 }, [0.1, 0.1, 0.1]))).toBeLessThan(0.07)
    expect(Math.abs(luma(run({ blacks: -0.5 }, [0.5, 0.5, 0.5])) - 0.5)).toBeLessThan(0.01)
    expect(luma(run({ blacks: 0.5 }, [0.05, 0.05, 0.05]))).toBeGreaterThan(0.1)
  })

  it('whites move only the top of the range', () => {
    expect(luma(run({ whites: -0.5 }, [0.9, 0.9, 0.9]))).toBeLessThan(0.87)
    expect(luma(run({ whites: 0.5 }, [0.8, 0.8, 0.8]))).toBeGreaterThan(0.81)
    expect(Math.abs(luma(run({ whites: 1 }, [0.5, 0.5, 0.5])) - 0.5)).toBeLessThan(1e-9)
  })

  it('new sliders are listed (keyframable) and created at 0', () => {
    const keys = ADJUSTMENTS.map((a) => a.key)
    expect(keys).toEqual(expect.arrayContaining(['vibrance', 'whites', 'blacks']))
    const a = createColorAdjustments()
    expect([a.vibrance, a.whites, a.blacks]).toEqual([0, 0, 0])
  })

  it('migration fills the new fields on old projects without changing existing values', () => {
    const p = baseProject()
    const c = createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: 0 })
    const adj = c.visual.adjustments as unknown as Record<string, unknown>
    delete adj.vibrance
    delete adj.whites
    delete adj.blacks
    adj.contrast = 0.3
    delete (c.visual as unknown as Record<string, unknown>).lut
    p.clips[c.id] = c
    const m = migrateProject(JSON.parse(JSON.stringify(p)))
    const v = m.clips[c.id] as typeof c
    expect(v.visual.adjustments.vibrance).toBe(0)
    expect(v.visual.adjustments.blacks).toBe(0)
    expect(v.visual.adjustments.contrast).toBe(0.3)
    expect(v.visual.lut).toBeNull()
  })

  it('a clip with vibrance is not exported through the plain fast path', () => {
    const p = baseProject()
    const c = createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: 0 })
    c.visual.adjustments.vibrance = 0.4
    p.clips[c.id] = c
    const f = resolveFrame(p, 0)
    const L = f.layers[0]
    expect(L.adjustments.vibrance).toBeCloseTo(0.4)
    expect(plainBaseProblem(L, f)).toBeTruthy()
  })
})
