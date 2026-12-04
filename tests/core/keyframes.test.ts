import { describe, expect, it } from 'vitest'
import { applyEasing, getPath, interpolateKeyframes, setPath, sliceKeyframes, upsertKeyframe, type KeyframeMap } from '@core/index'

describe('keyframes', () => {
  const keys = [
    { id: 'a', time: 0, value: 0, easing: 'linear' as const },
    { id: 'b', time: 1000, value: 10, easing: 'hold' as const },
    { id: 'c', time: 2000, value: 20, easing: 'linear' as const }
  ]
  it('interpolates linear and hold, clamps outside', () => {
    expect(interpolateKeyframes(keys, -5)).toBe(0)
    expect(interpolateKeyframes(keys, 500)).toBe(5)
    expect(interpolateKeyframes(keys, 1500)).toBe(10)
    expect(interpolateKeyframes(keys, 2000)).toBe(20)
    expect(interpolateKeyframes(keys, 99999)).toBe(20)
    expect(interpolateKeyframes([], 0)).toBeUndefined()
  })
  it('easing curves hit endpoints and are monotonic', () => {
    for (const e of ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const) {
      expect(applyEasing(e, 0)).toBe(0)
      expect(applyEasing(e, 1)).toBeCloseTo(1)
      expect(applyEasing(e, 0.6)).toBeGreaterThan(applyEasing(e, 0.4))
    }
    expect(applyEasing('ease-in', 0.5)).toBeLessThan(0.5)
    expect(applyEasing('ease-out', 0.5)).toBeGreaterThan(0.5)
  })
  it('upserts sorted and replaces near-duplicates', () => {
    const map: KeyframeMap = {}
    upsertKeyframe(map, 'x', 2000, 2)
    upsertKeyframe(map, 'x', 0, 0)
    upsertKeyframe(map, 'x', 2500, 5, 'linear', 1000)
    expect(map.x.map((k) => [k.time, k.value])).toEqual([
      [0, 0],
      [2000, 5]
    ])
  })
  it('slices keyframes preserving the visible animation', () => {
    const sliced = sliceKeyframes({ x: keys }, 500, 1500)
    expect(sliced.x[0]).toMatchObject({ time: 0, value: 5 })
    expect(interpolateKeyframes(sliced.x, 250)).toBeCloseTo(7.5)
    expect(sliced.x[sliced.x.length - 1]).toMatchObject({ time: 1000, value: 10 })
  })
  it('reads and writes nested paths including effects by id', () => {
    const obj = { visual: { transform: { x: 0.5 }, effects: [{ id: 'fx1', params: { amount: 3 } }] } }
    expect(getPath(obj, 'visual.transform.x')).toBe(0.5)
    expect(getPath(obj, 'visual.effects.fx1.amount')).toBe(3)
    expect(setPath(obj, 'visual.effects.fx1.amount', 7)).toBe(true)
    expect(obj.visual.effects[0].params.amount).toBe(7)
    expect(setPath(obj, 'visual.nope.x', 1)).toBe(false)
  })
})
