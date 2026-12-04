import { describe, expect, it, vi } from 'vitest'

vi.stubGlobal('window', {})
const { peaksForSpan, displayLevel } = await import('@renderer/features/timeline/clipVisuals')

describe('waveform envelope', () => {
  const w = { peaksPerSecond: 10, peaks: Array.from({ length: 100 }, (_, i) => i / 100) }
  it('takes the max of each column span', () => {
    const cols = Array.from(peaksForSpan(w, 0, 2, 4))
    expect(cols.map((v) => +v.toFixed(2))).toEqual([0.04, 0.09, 0.14, 0.19])
  })
  it('handles reversed spans and spans beyond the data', () => {
    const rev = Array.from(peaksForSpan(w, 2, 0, 2)).map((v) => +v.toFixed(2))
    expect(rev).toEqual([0.19, 0.09])
    const past = Array.from(peaksForSpan(w, 9.5, 11, 3)).map((v) => +v.toFixed(2))
    expect(past).toEqual([0.99, 0, 0])
  })
  it('zoomed in past one peak per column still shows a value', () => {
    const cols = Array.from(peaksForSpan(w, 1, 1.1, 10))
    expect(cols.every((v) => v > 0)).toBe(true)
  })
})

describe('waveform display scale', () => {
  it('maps peaks onto a 48 dB scale', () => {
    expect(displayLevel(1)).toBe(1)
    expect(displayLevel(0.125)).toBeCloseTo(0.624, 2) // -18 dBFS
    expect(displayLevel(0.001)).toBe(0) // below -48 dB
    expect(displayLevel(0)).toBe(0)
    expect(displayLevel(2)).toBe(1)
  })
})
