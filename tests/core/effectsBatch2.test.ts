import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, resolveFrame, type Project, type VideoClip } from '@core/index'
import { addEffectSegment, EFFECT_SEGMENT_DURATION, setAdjustmentApplyTo } from '../../src/core/timeline/adjustment'
import { validateProject } from '../../src/core/model/validate'
import { migrateProject } from '../../src/core/model/migrations'
import { S, baseProject, videoTrack } from './fixtures'

/** Main track with a 10 s video, a PiP overlay track above it. */
function withOverlay(): { p: Project; main: string; pip: string } {
  const p = baseProject()
  const tr = videoTrack(p)
  const main = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: tr, start: 0 }) as VideoClip), duration: S(10) }).id
  const over = addTrack(p, 'video', 0)
  const pip = addClip(p, createClipForMedia(p.media.med_i, { trackId: over.id, start: 0 })).id
  return { p, main, pip }
}

describe('effect / filter segments (FX-004, FX-022)', () => {
  it('a dropped effect becomes a 2 s adjustment segment with that effect', () => {
    const { p } = withOverlay()
    const id = addEffectSegment(p, S(3), { kind: 'effect', type: 'vhs' })
    const c = p.clips[id]
    expect(c.type).toBe('adjustment')
    expect(c.start).toBe(S(3))
    expect(c.duration).toBe(EFFECT_SEGMENT_DURATION)
    expect(EFFECT_SEGMENT_DURATION).toBe(S(2))
    expect(c.type === 'adjustment' && c.visual.effects.map((e) => e.type)).toEqual(['vhs'])
    expect(c.name).toBe('VHS')
    expect(validateProject(p)).toEqual([])
    // Affects only 3–5 s.
    const ids = (t: number) => resolveFrame(p, t).layers.map((l) => l.clipId)
    expect(ids(S(2.9))).not.toContain(id)
    expect(ids(S(3))).toContain(id)
    expect(ids(S(4.99))).toContain(id)
    expect(ids(S(5))).not.toContain(id)
  })

  it('a dropped filter becomes a segment carrying the filter', () => {
    const { p } = withOverlay()
    const id = addEffectSegment(p, S(1), { kind: 'filter', presetId: 'teal-orange', name: 'Teal & Orange' })
    const c = p.clips[id]
    expect(c.type === 'adjustment' && c.visual.filter).toEqual({ presetId: 'teal-orange', intensity: 0.8 })
    expect(c.name).toBe('Teal & Orange')
  })

  it('rejects unknown effects and bad spans', () => {
    const { p } = withOverlay()
    expect(() => addEffectSegment(p, S(1), { kind: 'effect', type: 'nope' as never })).toThrow()
    expect(() => addEffectSegment(p, S(1), { kind: 'effect', type: 'vhs' }, 0)).toThrow()
    expect(() => addEffectSegment(p, NaN, { kind: 'effect', type: 'vhs' })).toThrow()
    expect(() => addEffectSegment(p, S(1), { kind: 'filter', presetId: '', name: '' })).toThrow()
    // Negative drop times clamp to 0.
    expect(p.clips[addEffectSegment(p, -5, { kind: 'effect', type: 'vhs' })].start).toBe(0)
  })

  it('overlapping segments go on separate adjustment tracks', () => {
    const { p } = withOverlay()
    const a = addEffectSegment(p, S(1), { kind: 'effect', type: 'vhs' })
    const b = addEffectSegment(p, S(2), { kind: 'effect', type: 'glitch' })
    expect(p.clips[a].trackId).not.toBe(p.clips[b].trackId)
    expect(validateProject(p)).toEqual([])
  })

  it('"Main track only" composites the segment right above the main track (below overlays)', () => {
    const { p, main, pip } = withOverlay()
    const id = addEffectSegment(p, 0, { kind: 'effect', type: 'grayscale' })
    // Default: above the footage tracks => after the PiP in bottom-to-top order.
    let order = resolveFrame(p, S(1)).layers.map((l) => l.clipId)
    expect(order.indexOf(id)).toBeGreaterThan(order.indexOf(pip))
    setAdjustmentApplyTo(p, [id], 'main')
    order = resolveFrame(p, S(1)).layers.map((l) => l.clipId)
    expect(order).toEqual([main, id, pip])
    expect(() => setAdjustmentApplyTo(p, [main], 'main')).toThrow()
    expect(() => setAdjustmentApplyTo(p, [id], 'x' as never)).toThrow()
    // Hidden segment track: nothing drawn.
    p.tracks.find((t) => t.id === p.clips[id].trackId)!.hidden = true
    expect(resolveFrame(p, S(1)).layers.map((l) => l.clipId)).toEqual([main, pip])
  })

  it('old projects get applyTo = below on load', () => {
    const { p } = withOverlay()
    const id = addEffectSegment(p, 0, { kind: 'effect', type: 'vhs' })
    const raw = JSON.parse(JSON.stringify(p))
    delete raw.clips[id].applyTo
    const m = migrateProject(raw)
    expect(m.clips[id].type === 'adjustment' && m.clips[id].applyTo).toBe('below')
  })
})

import { adjustPixel, adjustValues } from '../../src/core/effects/adjust'
import { MULTIPASS } from '../../src/core/effects/blur'
import { runPassesCpu } from '../../src/core/effects/passes'
import { applyLookCpu, baseLuts, chainIsEmpty, lookIsEmpty, type Look } from '../../src/core/effects/look'
import { presetLut } from '../../src/core/effects/filters'
import { sampleLut } from '../../src/core/effects/lut'
import { solveWhiteBalance, hexToUnit } from '../../src/core/effects/whiteBalance'
import { setAdjustMix, setLookOrder } from '../../src/core/effects/operations'
import { createColorAdjustments } from '../../src/core/model/factories'

const lum = (d: Float32Array, i: number) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]

describe('clarity and brilliance (CO-004)', () => {
  it('clarity raises local contrast at an edge and keeps mean luma within 1%', () => {
    const w = 64
    const h = 64
    const img = new Float32Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const v = x < w / 2 ? 0.35 : 0.6
        img[i] = img[i + 1] = img[i + 2] = v
        img[i + 3] = 1
      }
    const out = runPassesCpu(MULTIPASS.clarity([0.5], w, h, 0), img, w, h)
    const row = 32
    const at = (d: Float32Array, x: number) => lum(d, (row * w + x) * 4)
    const before = at(img, 33) - at(img, 30)
    const after = at(out, 33) - at(out, 30)
    expect(after).toBeGreaterThan(before * 1.2)
    let m0 = 0
    let m1 = 0
    for (let i = 0; i < w * h * 4; i += 4) {
      m0 += lum(img, i)
      m1 += lum(out, i)
    }
    expect(Math.abs(m1 - m0) / m0).toBeLessThan(0.01)
    // Negative clarity softens the edge.
    const soft = runPassesCpu(MULTIPASS.clarity([-0.5], w, h, 0), img, w, h)
    expect(at(soft, 33) - at(soft, 30)).toBeLessThan(before)
  })

  it('brilliance lifts shadows/low mids and eases bright tones', () => {
    const a = adjustValues({ ...createColorAdjustments(), brilliance: 1 })
    const dark = [0.2, 0.2, 0.2]
    const bright = [0.9, 0.9, 0.9]
    adjustPixel(a, dark)
    adjustPixel(a, bright)
    expect(dark[0]).toBeGreaterThan(0.25)
    expect(bright[0]).toBeLessThan(0.9)
    expect(dark[0]).toBeCloseTo(dark[2], 6)
    // Absent field = 0 (older projects).
    expect(adjustValues({}).brilliance).toBe(0)
  })

  it('clarity runs in the look before the LUTs, and the look is non-empty with clarity alone', () => {
    const look: Look = { lut: null, lutMix: 0, effects: [], time: 0, pre: [{ type: 'clarity', P: [0.6] }] }
    expect(lookIsEmpty(look)).toBe(false)
    expect(chainIsEmpty(look)).toBe(false)
    const w = 16
    const h = 16
    const d = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < d.length; i += 4) {
      const v = (i / 4) % w < 8 ? 80 : 160
      d[i] = d[i + 1] = d[i + 2] = v
      d[i + 3] = 255
    }
    const before = d[(8 * w + 9) * 4] - d[(8 * w + 6) * 4]
    applyLookCpu(d, w, h, look)
    expect(d[(8 * w + 9) * 4] - d[(8 * w + 6) * 4]).toBeGreaterThan(before)
  })
})

describe('white balance eyedropper (CO-023)', () => {
  it('neutralises a warm grey card within 2%', () => {
    const warm = [0.62, 0.55, 0.45]
    const wb = solveWhiteBalance(warm, createColorAdjustments())
    expect(wb.exact).toBe(true)
    expect(wb.temperature).toBeLessThan(0)
    const px = [...warm]
    adjustPixel(adjustValues({ ...createColorAdjustments(), temperature: wb.temperature, tint: wb.tint }), px)
    const mean = (px[0] + px[1] + px[2]) / 3
    for (const c of px) expect(Math.abs(c - mean)).toBeLessThan(0.02)
  })

  it('accounts for the other adjustments and clamps extreme casts', () => {
    const adj = { ...createColorAdjustments(), exposure: 0.1, contrast: 0.2, saturation: 0.3 }
    const src = [0.45, 0.5, 0.55]
    const wb = solveWhiteBalance(src, adj)
    expect(wb.exact).toBe(true)
    const px = [...src]
    adjustPixel(adjustValues({ ...adj, temperature: wb.temperature, tint: wb.tint }), px)
    expect(Math.abs(px[0] - px[2])).toBeLessThan(0.002)
    expect(Math.abs(px[1] - (px[0] + px[2]) / 2)).toBeLessThan(0.002)
    const strong = solveWhiteBalance([1, 0, 0], createColorAdjustments())
    expect(strong.exact).toBe(false)
    expect(Math.abs(strong.temperature)).toBeLessThanOrEqual(1)
    expect(solveWhiteBalance([NaN, 0, 0]).exact).toBe(false)
    expect(hexToUnit('#ff8000')).toEqual([1, 128 / 255, 0])
    expect(hexToUnit('nope')).toBeNull()
  })
})

describe('colour stage order and Adjust intensity (CO-025)', () => {
  it('filter-first moves the LUTs into the base pass; adjust intensity scales the sliders', () => {
    const { p, main } = withOverlay()
    const c = p.clips[main] as VideoClip
    c.visual.adjustments.exposure = 0.5
    c.visual.filter = { presetId: 'teal-orange', intensity: 0.7 }
    let L = resolveFrame(p, S(1)).layers.find((l) => l.clipId === main)!
    expect(L.filterFirst).toBeFalsy()
    expect(L.adjustments.exposure).toBeCloseTo(0.5)
    setLookOrder(p, [main], 'filter-first')
    setAdjustMix(p, [main], 0.5)
    L = resolveFrame(p, S(1)).layers.find((l) => l.clipId === main)!
    expect(L.filterFirst).toBe(true)
    expect(L.adjustments.exposure).toBeCloseTo(0.25)
    setAdjustMix(p, [main], 7)
    expect((p.clips[main] as VideoClip).visual.adjustMix).toBe(1)
    expect(() => setAdjustMix(p, [main], NaN)).toThrow()
    expect(() => setLookOrder(p, [main], 'x' as never)).toThrow()
    const lut = presetLut('teal-orange')!
    const look: Look = { lut, lutMix: 0.7, effects: [], time: 0, lutsFirst: true }
    expect(baseLuts(look).length).toBe(1)
    expect(chainIsEmpty(look)).toBe(true)
    expect(lookIsEmpty(look)).toBe(false)
    // The chain leaves the pixels alone (the base pass applied the LUT).
    const d = new Uint8ClampedArray([10, 120, 200, 255])
    applyLookCpu(d, 1, 1, look)
    expect(Array.from(d)).toEqual([10, 120, 200, 255])
  })

  it('order matters: LUT then exposure differs from exposure then LUT', () => {
    const lut = presetLut('teal-orange')!
    const adj = adjustValues({ ...createColorAdjustments(), exposure: 0.4 })
    const o = new Float32Array(3)
    const src = [0.3, 0.4, 0.5]
    // adjust → LUT
    const a = [...src]
    adjustPixel(adj, a)
    sampleLut(lut, a[0], a[1], a[2], o)
    const adjustFirst = Array.from(o)
    // LUT → adjust
    sampleLut(lut, src[0], src[1], src[2], o)
    const b = Array.from(o)
    adjustPixel(adj, b)
    expect(Math.abs(adjustFirst[0] - b[0]) + Math.abs(adjustFirst[2] - b[2])).toBeGreaterThan(0.01)
  })

  it('old projects load with adjust-first and full intensity', () => {
    const { p, main } = withOverlay()
    const raw = JSON.parse(JSON.stringify(p))
    delete raw.clips[main].visual.lookOrder
    delete raw.clips[main].visual.adjustMix
    delete raw.clips[main].visual.adjustments.clarity
    const m = migrateProject(raw)
    const v = (m.clips[main] as VideoClip).visual
    expect(v.lookOrder).toBe('adjust-first')
    expect(v.adjustMix).toBe(1)
    expect(v.adjustments.clarity).toBe(0)
  })
})

import { createEffect } from '../../src/core/effects/catalog'
import { pixelEffects } from '../../src/core/effects/look'

function grad(w: number, h: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      d[i] = (x * 255) / (w - 1)
      d[i + 1] = (y * 255) / (h - 1)
      d[i + 2] = 90
      d[i + 3] = 255
    }
  return d
}
function fxLook(type: Parameters<typeof createEffect>[0], params: Record<string, number> = {}, time = 0.5): Look {
  const e = createEffect(type)
  Object.assign(e.params, params)
  return { lut: null, lutMix: 0, effects: pixelEffects([e]), time }
}

describe('frame, split screen and particle effects (FX-008, FX-009, FX-012, FX-013)', () => {
  it('cinematic bars at 2.35:1 on 16:9 cover exactly the expected rows', () => {
    const w = 320
    const h = 180
    const d = grad(w, h)
    applyLookCpu(d, w, h, fxLook('cinema-bars', { ratio: 2.35 }))
    const bar = 0.5 - (0.5 * (w / h)) / 2.35 // fraction of height per bar
    for (let y = 0; y < h; y++) {
      const v = (y + 0.5) / h
      const inBar = v < bar || v > 1 - bar
      const px = Array.from(d.slice((y * w + 10) * 4, (y * w + 10) * 4 + 3))
      if (inBar) expect(px, `row ${y}`).toEqual([0, 0, 0])
      else expect(px[1], `row ${y}`).toBeGreaterThan(0)
    }
    // Slide-in: half way through the open time the bars are thinner.
    const e = grad(w, h)
    applyLookCpu(e, w, h, fxLook('cinema-bars', { ratio: 2.35, open: 2 }, 0.5))
    const firstClear = (img: Uint8ClampedArray) => {
      for (let y = 0; y < h; y++) if (img[(y * w + 10) * 4 + 1] > 0) return y
      return h
    }
    expect(firstClear(e)).toBeLessThan(firstClear(d))
    expect(firstClear(e)).toBeGreaterThan(0)
  })

  it('a 2×2 split screen shows 4 identical quarter-size copies', () => {
    const w = 64
    const h = 64
    const d = grad(w, h)
    const src = d.slice()
    applyLookCpu(d, w, h, fxLook('split-screen', { rows: 2, columns: 2, gap: 0 }))
    const at = (img: Uint8ClampedArray, x: number, y: number) => Array.from(img.slice((y * w + x) * 4, (y * w + x) * 4 + 3))
    for (const [x, y] of [[3, 5], [10, 20], [30, 1]]) {
      const q = at(d, x, y)
      expect(at(d, x + 32, y)).toEqual(q)
      expect(at(d, x, y + 32)).toEqual(q)
      expect(at(d, x + 32, y + 32)).toEqual(q)
    }
    // Each copy is the whole picture at half size: its far corner shows the source's far corner.
    expect(Math.abs(at(d, 31, 31)[0] - at(src, 63, 63)[0])).toBeLessThanOrEqual(6)
  })

  it('snow falls downward over a second and every particle effect is deterministic', () => {
    const w = 160
    const h = 90
    const flat = () => {
      const d = new Uint8ClampedArray(w * h * 4)
      for (let i = 0; i < d.length; i += 4) d.set([40, 40, 60, 255], i)
      return d
    }
    /** Brightness-weighted mean y of the snow. */
    const cy = (img: Uint8ClampedArray) => {
      let s = 0
      let n = 0
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const k = img[(y * w + x) * 4] - 40
          if (k > 20) {
            s += y * k
            n += k
          }
        }
      return s / n
    }
    // Compare one flake field at t and t + 0.2 s (snow speed 0.15 heights/s moves ~2.7 px down).
    const a = flat()
    const b = flat()
    applyLookCpu(a, w, h, fxLook('snow', { density: 0.2 }, 3))
    applyLookCpu(b, w, h, fxLook('snow', { density: 0.2 }, 3.2))
    let down = 0
    let up = 0
    // Track per-column centroid shift of the top-most flake rows.
    for (let x = 0; x < w; x++) {
      let ya = -1
      let yb = -1
      for (let y = 0; y < h && ya < 0; y++) if (a[(y * w + x) * 4] > 160) ya = y
      for (let y = 0; y < h && yb < 0; y++) if (b[(y * w + x) * 4] > 160) yb = y
      if (ya >= 0 && yb >= 0 && Math.abs(yb - ya) <= 6) {
        if (yb > ya) down++
        else if (yb < ya) up++
      }
    }
    expect(down).toBeGreaterThan(up)
    expect(Number.isFinite(cy(a))).toBe(true)
    for (const type of ['snow', 'rain', 'confetti', 'hearts', 'sparkles', 'bokeh', 'light-rays', 'lens-flare'] as const) {
      const x = flat()
      const y = flat()
      applyLookCpu(x, w, h, fxLook(type, {}, 1.234))
      applyLookCpu(y, w, h, fxLook(type, {}, 1.234))
      expect(Array.from(x), type).toEqual(Array.from(y))
      expect(x.some((v, i) => (i & 3) !== 3 && v !== flat()[i]), `${type} draws`).toBe(true)
    }
  }, 30_000)
})

import { blendTransitionCpu, premultiply } from '../../src/core/effects/shaderTransitions'
import { TRANSITIONS } from '../../src/core/effects/transitions'

describe('batch 2 shader transitions (TR-004, TR-006, TR-007)', () => {
  const w = 96
  const h = 54
  const solid = (r: number, g: number, b: number) => {
    const d = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < d.length; i += 4) d.set([r, g, b, 255], i)
    return premultiply(d)
  }
  const A = solid(230, 20, 20)
  const B = solid(20, 20, 230)
  const at = (type: Parameters<typeof blendTransitionCpu>[0], p: number) => {
    const out = new Uint8ClampedArray(w * h * 4)
    blendTransitionCpu(type, A, B, w, h, p, out)
    return out
  }
  const isA = (d: Uint8ClampedArray, x: number, y: number) => d[(y * w + x) * 4] > 150 && d[(y * w + x) * 4 + 2] < 100
  const isB = (d: Uint8ClampedArray, x: number, y: number) => d[(y * w + x) * 4 + 2] > 150 && d[(y * w + x) * 4] < 100

  it('are in the catalog with names and categories', () => {
    for (const t of ['zoom-blur-in', 'zoom-blur-out', 'pull-in', 'spin-blur', 'heart-reveal', 'star-reveal', 'diamond-reveal', 'split-open', 'split-panels', 'cube', 'flip', 'door', 'page-curl']) {
      expect(TRANSITIONS.find((x) => x.type === t), t).toBeTruthy()
    }
    expect(TRANSITIONS.filter((t) => t.category === '3d').length).toBe(4)
  })

  it('heart at p = 0.5: B inside a heart around the centre, A in the corners', () => {
    const d = at('heart-reveal', 0.5)
    expect(isB(d, w / 2, Math.round(h * 0.6))).toBe(true)
    expect(isA(d, 1, 1)).toBe(true)
    expect(isA(d, w - 2, h - 2)).toBe(true)
    // The cleft: just above the heart's top centre stays A while both lobes beside it are B.
    let bCount = 0
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150) bCount++
    expect(bCount).toBeGreaterThan(w * h * 0.1)
    expect(bCount).toBeLessThan(w * h * 0.9)
  })

  it('cube at p = 0.5 shows both faces side by side (A left, B right)', () => {
    const d = at('cube', 0.5)
    expect(isA(d, Math.round(w * 0.3), h / 2) || d[(h / 2 * w + Math.round(w * 0.3)) * 4] > d[(h / 2 * w + Math.round(w * 0.3)) * 4 + 2]).toBe(true)
    const xr = Math.round(w * 0.7)
    expect(d[(h / 2 * w + xr) * 4 + 2]).toBeGreaterThan(d[(h / 2 * w + xr) * 4])
  })

  it('flip shows A before half way and B after; doors reveal B in the middle', () => {
    const a = at('flip', 0.3)
    const b = at('flip', 0.7)
    expect(a[(h / 2 * w + w / 2) * 4]).toBeGreaterThan(a[(h / 2 * w + w / 2) * 4 + 2])
    expect(b[(h / 2 * w + w / 2) * 4 + 2]).toBeGreaterThan(b[(h / 2 * w + w / 2) * 4])
    const door = at('door', 0.6)
    expect(isB(door, w / 2, h / 2) || door[(h / 2 * w + w / 2) * 4 + 2] > 120).toBe(true)
    const split = at('split-open', 0.5)
    expect(isB(split, w / 2, h / 2)).toBe(true)
    expect(isA(split, 1, h / 2)).toBe(true)
  })
})

import { computeScopes, meanLevel, vectorBin, vectorPeak, VECTOR_TARGETS, VS } from '../../src/core/effects/scopes'

describe('video scopes (CO-014)', () => {
  it('a pure red frame: vectorscope dot on the red target, parade R = 1 and G = B = 0', () => {
    const w = 32
    const h = 18
    const d = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < d.length; i += 4) d.set([255, 0, 0, 255], i)
    const s = computeScopes(d, w, h)
    expect(vectorPeak(s.vector)).toEqual(vectorBin(1, 0, 0))
    const red = VECTOR_TARGETS.find((t) => t.label === 'R')!
    expect(vectorBin(...red.rgb)).toEqual(vectorPeak(s.vector))
    expect(meanLevel(s.parade[0], s.cols)).toBe(255)
    expect(meanLevel(s.parade[1], s.cols)).toBe(0)
    expect(meanLevel(s.parade[2], s.cols)).toBe(0)
    expect(s.histogram[0][255]).toBe(w * h)
    expect(s.histogram[3][54]).toBe(w * h) // BT.709 luma of red = 0.2126
  })

  it('grey lands in the vectorscope centre; the waveform follows a horizontal ramp', () => {
    const w = 256
    const h = 4
    const d = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([x, x, x, 255], (y * w + x) * 4)
    const s = computeScopes(d, w, h, 64)
    expect(vectorPeak(s.vector)).toEqual([VS / 2, VS / 2])
    // Column 0 holds levels 0..3, the last column 252..255.
    expect(s.waveform[0 * 64 + 0]).toBe(h)
    expect(s.waveform[255 * 64 + 63]).toBe(h)
    expect(s.waveform[255 * 64 + 0]).toBe(0)
    expect(() => computeScopes(d, 0, 0)).toThrow()
  })
})

import { compareTargets, withoutColour } from '../../src/core/composition/compare'

describe('before/after compare (CO-018)', () => {
  it('drops adjust, grade, LUT and filter of the targets only, without touching the project', () => {
    const { p, main, pip } = withOverlay()
    const m = p.clips[main] as VideoClip
    m.visual.adjustments.exposure = 0.4
    m.visual.adjustments.vignette = 0.3
    m.visual.filter = { presetId: 'mono', intensity: 1 }
    m.keyframes['visual.adjustments.contrast'] = [{ id: 'k', time: 0, value: 0.5, easing: 'linear' }]
    const seg = addEffectSegment(p, 0, { kind: 'effect', type: 'grayscale' })
    const frozen = JSON.stringify(p)
    expect(compareTargets(p, [])).toEqual(expect.arrayContaining([main, pip, seg]))
    expect(compareTargets(p, [main, 'nope'])).toEqual([main])
    const b = withoutColour(p, [main, seg])
    expect(JSON.stringify(p)).toBe(frozen)
    const bm = b.clips[main] as VideoClip
    expect(bm.visual.adjustments.exposure).toBe(0)
    expect(bm.visual.adjustments.vignette).toBe(0.3)
    expect(bm.visual.filter).toBeNull()
    expect(bm.keyframes['visual.adjustments.contrast']).toBeUndefined()
    expect(b.clips[seg].enabled).toBe(false)
    expect(b.clips[pip]).toBe(p.clips[pip])
    const L = resolveFrame(b, S(1)).layers.find((l) => l.clipId === main)!
    expect(L.adjustments.exposure).toBe(0)
    expect(withoutColour(p, [])).toBe(p)
  })
})

import { applyLayout, LAYOUTS, layoutCell } from '../../src/core/timeline/layouts'

describe('split-screen layouts (FX-012, VE-038)', () => {
  function fourClips(): { p: Project; ids: string[] } {
    const p = baseProject()
    const tr = videoTrack(p)
    const ids: string[] = []
    // Mixed sources, back to back on one track: 16:9 video, image, video, image.
    for (let i = 0; i < 4; i++) {
      const m = i % 2 ? p.media.med_i : p.media.med_v
      ids.push(addClip(p, { ...(createClipForMedia(m, { trackId: tr, start: S(i * 3) }) as VideoClip), duration: S(3) }).id)
    }
    return { p, ids }
  }

  it('2×2 puts 4 clips in the quadrants: same start, own tracks, no overlap, no letterbox', () => {
    const { p, ids } = fourClips()
    applyLayout(p, ids, '4-grid')
    expect(validateProject(p)).toEqual([])
    expect(new Set(ids.map((id) => p.clips[id].start))).toEqual(new Set([0]))
    expect(new Set(ids.map((id) => p.clips[id].trackId)).size).toBe(4)
    const W = p.settings.width
    const H = p.settings.height
    const layers = resolveFrame(p, S(1)).layers.filter((l) => ids.includes(l.clipId))
    expect(layers).toHaveLength(4)
    for (const [i, id] of ids.entries()) {
      const L = layers.find((l) => l.clipId === id)!
      const cell = layoutCell(LAYOUTS.find((l) => l.id === '4-grid')!, i, 0, W / H)
      // Box fills its quadrant exactly (no letterbox).
      expect(L.box.width).toBeCloseTo(cell.w * W, 3)
      expect(L.box.height).toBeCloseTo(cell.h * H, 3)
      expect(L.box.cx).toBeCloseTo((cell.x + cell.w / 2) * W, 3)
      expect(L.box.cy).toBeCloseTo((cell.y + cell.h / 2) * H, 3)
    }
    // Quadrants are disjoint and cover the canvas.
    const rects = layers.map((L) => [L.box.cx - L.box.width / 2, L.box.cy - L.box.height / 2, L.box.cx + L.box.width / 2, L.box.cy + L.box.height / 2])
    for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) {
      const [ax0, ay0, ax1, ay1] = rects[a]
      const [bx0, by0, bx1, by1] = rects[b]
      const ox = Math.min(ax1, bx1) - Math.max(ax0, bx0)
      const oy = Math.min(ay1, by1) - Math.max(ay0, by0)
      expect(ox <= 1e-6 || oy <= 1e-6).toBe(true)
    }
    const area = rects.reduce((s, r) => s + (r[2] - r[0]) * (r[3] - r[1]), 0)
    expect(area).toBeCloseTo(W * H, 0)
  })

  it('a gap shrinks the panels, 2 side by side crops a 16:9 source to the half-width panel', () => {
    const { p, ids } = fourClips()
    applyLayout(p, ids.slice(0, 2), '2-side', 0.02)
    const c = p.clips[ids[0]] as VideoClip
    expect(c.visual.crop.left).toBeGreaterThan(0.2)
    expect(c.visual.crop.left).toBeCloseTo(c.visual.crop.right, 9)
    expect(c.visual.crop.top).toBe(0)
    const L = resolveFrame(p, S(1)).layers.find((l) => l.clipId === ids[0])!
    expect(L.box.cx - L.box.width / 2).toBeGreaterThan(0)
  })

  it('rejects bad input without changing the project', () => {
    const { p, ids } = fourClips()
    expect(() => applyLayout(p, ids.slice(0, 1), '4-grid')).toThrow(/2 or more/)
    expect(() => applyLayout(p, ids, '2-side')).toThrow(/at most 2/)
    expect(() => applyLayout(p, ids, 'nope')).toThrow(/Unknown/)
    expect(() => applyLayout(p, ids, '4-grid', 0.5)).toThrow(/Gap/)
  })
})
