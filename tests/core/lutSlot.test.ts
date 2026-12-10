import { describe, expect, it } from 'vitest'
import { LutParseError, buildLut, parse3dl, parseCube, parseLutFile, sampleLut } from '../../src/core/effects/lut'
import { applyLookCpu, lookIsEmpty, lookLuts } from '../../src/core/effects/look'
import { presetLut } from '../../src/core/effects/filters'
import { setLutSlot } from '../../src/core/effects/operations'
import { resolveFrame } from '../../src/core/composition/resolve'
import { plainBaseProblem } from '../../src/core/export/directPlan'
import { createVideoClip } from '../../src/core/model/factories'
import { baseProject, videoTrack } from './fixtures'

const at = (lut: ReturnType<typeof parseCube>, r: number, g: number, b: number) => {
  const o = [0, 0, 0]
  sampleLut(lut, r, g, b, o)
  return o
}

/** A .3dl file (12-bit output) of `fn`, blue fastest, with an input shaper line. */
function make3dl(n: number, fn: (r: number, g: number, b: number) => number[], header = true): string {
  const lines: string[] = []
  if (header) lines.push(Array.from({ length: n }, (_, i) => Math.round((i * 1023) / (n - 1))).join(' '))
  for (let r = 0; r < n; r++)
    for (let g = 0; g < n; g++)
      for (let b = 0; b < n; b++) lines.push(fn(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => Math.round(v * 4095)).join(' '))
  return '# test\n' + lines.join('\n') + '\n'
}

describe('LUT formats (CO-010)', () => {
  it('parses .3dl with blue varying fastest', () => {
    // Swap red and blue: a pure red input must come out blue.
    const lut = parse3dl(make3dl(9, (r, g, b) => [b, g, r]))
    expect(lut.size).toBe(9)
    const o = at(lut, 1, 0, 0)
    expect(o[0]).toBeCloseTo(0, 3)
    expect(o[2]).toBeCloseTo(1, 3)
    const p = at(lut, 0.25, 0.5, 0.75)
    expect(p[0]).toBeCloseTo(0.75, 2)
    expect(p[2]).toBeCloseTo(0.25, 2)
  })

  it('parses a .3dl without shaper (size from the entry count) and with a Mesh header', () => {
    expect(parse3dl(make3dl(5, (r, g, b) => [r, g, b], false)).size).toBe(5)
    const mesh = make3dl(17, (r, g, b) => [r, g, b], false).replace('# test\n', 'Mesh 4 12\n')
    const lut = parse3dl(mesh)
    expect(lut.size).toBe(17)
    expect(at(lut, 0.3, 0.6, 0.9)[1]).toBeCloseTo(0.6, 2)
    expect(() => parse3dl('0 512 1023\n1 2 3\n')).toThrow(LutParseError)
  })

  it('expands a 1D .cube into a 3D LUT applying per-channel curves', () => {
    const n = 64
    const lines = ['TITLE "gamma"', `LUT_1D_SIZE ${n}`]
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1)
      lines.push(`${x ** 2} ${x} ${Math.sqrt(x)}`)
    }
    const lut = parseCube(lines.join('\n'))
    expect(lut.size).toBe(33)
    const o = at(lut, 0.5, 0.5, 0.5)
    expect(o[0]).toBeCloseTo(0.25, 2)
    expect(o[1]).toBeCloseTo(0.5, 2)
    expect(o[2]).toBeCloseTo(Math.SQRT1_2, 2)
    expect(() => parseCube('LUT_1D_SIZE 4\n0 0 0')).toThrow(LutParseError)
  })

  it('dispatches by extension', () => {
    expect(parseLutFile(make3dl(3, (r, g, b) => [r, g, b]), 'user:P/x.3DL').size).toBe(3)
    expect(parseLutFile('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n', 'user:P/x.cube').size).toBe(2)
    // Stable ids (CO-011) carry no extension: the format comes from the content.
    const sid = 'user:#123e4567-e89b-12d3-a456-426614174000'
    expect(parseLutFile(make3dl(3, (r, g, b) => [r, g, b]), sid).size).toBe(3)
    expect(parseLutFile('TITLE "a"\nLUT_1D_SIZE 2\n0 0 0\n1 1 1\n', sid).size).toBeGreaterThan(1)
    expect(parseLutFile('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n', sid).size).toBe(2)
  })
})

describe('separate LUT slot', () => {
  it('applies the LUT slot before the filter, each with its own intensity', () => {
    const invert = buildLut((r, g, b) => [1 - r, 1 - g, 1 - b], 17)
    const warm = presetLut('kodak-warm')!
    const look = { preLut: invert, preLutMix: 1, lut: warm, lutMix: 0.6, effects: [], time: 0 }
    expect(lookIsEmpty(look)).toBe(false)
    expect(lookIsEmpty({ preLut: invert, preLutMix: 0, lut: null, lutMix: 0, effects: [], time: 0 })).toBe(true)
    expect(lookLuts(look).map((l) => l.lut)).toEqual([invert, warm])
    const px = new Uint8ClampedArray([200, 100, 50, 255])
    applyLookCpu(px, 1, 1, look)
    const inv = [55 / 255, 155 / 255, 205 / 255]
    const w = at(warm, inv[0], inv[1], inv[2])
    const want = inv.map((v, c) => Math.round((v + (w[c] - v) * 0.6) * 255))
    for (let c = 0; c < 3; c++) expect(Math.abs(px[c] - want[c])).toBeLessThanOrEqual(1)
  })

  it('a clip carries a LUT and a filter at once; the LUT is resolved and disables the plain fast path', () => {
    const p = baseProject()
    const c = createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: 0 })
    p.clips[c.id] = c
    expect(plainBaseProblem(resolveFrame(p, 0).layers[0], resolveFrame(p, 0))).toBeNull()
    setLutSlot(p, c.id, 'user:Pack/LogC.3dl', 1.5)
    c.visual.filter = { presetId: 'kodak-warm', intensity: 0.8 }
    const f = resolveFrame(p, 0)
    expect(f.layers[0].lut).toEqual({ presetId: 'user:Pack/LogC.3dl', intensity: 1 })
    expect(f.layers[0].filter?.presetId).toBe('kodak-warm')
    c.visual.filter = null
    expect(plainBaseProblem(resolveFrame(p, 0).layers[0], resolveFrame(p, 0))).toMatch(/LUT/)
    setLutSlot(p, c.id, null)
    expect(c.visual.lut).toBeNull()
  })
})
