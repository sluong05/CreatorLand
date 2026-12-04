import { describe, expect, it } from 'vitest'
import { fitZoom, formatRuler, maxZoomFor, tickStep, toT, toX, visibleTicks } from '@renderer/features/timeline/geometry'

describe('timeline geometry', () => {
  it('converts time and pixels round-trip', () => {
    expect(toX(2_500_000, 60)).toBe(150)
    expect(toT(150, 60)).toBe(2_500_000)
  })
  it('chooses frame-level ticks when zoomed in and minutes when zoomed out', () => {
    expect(tickStep(2000, 30).major).toBeCloseTo(1 / 30 * 2) // 2 frames = 133px
    expect(tickStep(60, 30).major).toBe(2)
    expect(tickStep(2, 30).major).toBe(60)
  })
  it('labels with frames only at frame zoom', () => {
    expect(formatRuler(62.5, 30, false)).toBe('1:02')
    expect(formatRuler(62.5, 30, true)).toBe('15f')
    expect(formatRuler(62, 30, true)).toBe('1:02')
    expect(formatRuler(3725, 30, false)).toBe('1:02:05')
  })
  it('only generates ticks for the visible window', () => {
    const ticks = visibleTicks(2000, 30, 7_000_000, 7_002_000) // an hour in, frame zoom
    expect(ticks.length).toBeLessThan(200)
    expect(ticks[0].x).toBeGreaterThanOrEqual(7_000_000 - 1000)
  })
  it('fit and max zoom', () => {
    expect(fitZoom(10_000_000, 1000)).toBeCloseTo(95)
    expect(maxZoomFor(3600e6)).toBeGreaterThan(2000) // 1 h: full 2000 px/s zoom still fits
    expect(maxZoomFor(36000e6)).toBeLessThan(500) // 10 h: zoom is capped
  })
})
