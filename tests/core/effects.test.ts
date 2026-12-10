import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, createTextClip, resolveFrame, transitionStyle, validateProject, type ImageClip, type TransitionType } from '@core/index'
import { EFFECTS, createEffect, effectDef, paramValue } from '@core/effects/catalog'
import { KERNELS, hash3, pcg } from '@core/effects/kernels'
import { applyLookCpu, hasPixelKernel, lookIsEmpty, pixelEffects, type Look } from '@core/effects/look'
import { buildLut, identityLut, parseCube, sampleLut, serializeCube, LutParseError } from '@core/effects/lut'
import { FILTER_PRESETS, gradeColor, presetLut } from '@core/effects/filters'
import { TRANSITIONS, extendedTransitionStyle } from '@core/effects/transitions'
import { SHADER_TRANSITION_TYPES, TRANSITION_KERNELS, TRANSITION_GLSL_HEADER, blendTransitionCpu, fbm, isShaderTransition, premultiply, vnoise } from '@core/effects/shaderTransitions'
import { LOOP_PRESETS, effectMotion, loopMotion } from '@core/effects/animations'
import { addEffect, applyTransitionNear, cutNear, moveEffect, removeEffect, setEffectParam, setFilter, setLoopAnimation, visualCuts } from '@core/effects/operations'
import { S, baseProject, videoTrack } from './fixtures'

/** Asymmetric test image: horizontal red ramp, vertical green ramp, blue checker, opaque. */
function testImage(w = 48, h = 32): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      d[i] = (x / (w - 1)) * 255
      d[i + 1] = (y / (h - 1)) * 255
      d[i + 2] = ((x >> 2) + (y >> 2)) % 2 ? 200 : 40
      d[i + 3] = 255
    }
  return d
}

const look = (type: Parameters<typeof createEffect>[0], params: Record<string, number> = {}, time = 0): Look => {
  const e = createEffect(type)
  Object.assign(e.params, params)
  return { lut: null, lutMix: 0, effects: pixelEffects([e]), time }
}

const diff = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
  return s / a.length
}

describe('effect catalog', () => {
  it('has a kernel for every pixel effect and valid parameter ranges', () => {
    expect(EFFECTS.length).toBeGreaterThanOrEqual(30)
    for (const d of EFFECTS) {
      if (!d.transform) expect(hasPixelKernel(d.type), d.type).toBe(true)
      expect(d.params.length).toBeLessThanOrEqual(4) // the GPU passes 4 params
      for (const p of d.params) {
        expect(p.min).toBeLessThan(p.max)
        expect(p.default).toBeGreaterThanOrEqual(p.min)
        expect(p.default).toBeLessThanOrEqual(p.max)
      }
      const e = createEffect(d.type)
      expect(Object.keys(e.params)).toEqual(d.params.map((p) => p.key))
    }
    expect(new Set(EFFECTS.map((e) => e.type)).size).toBe(EFFECTS.length)
  })

  it('clamps parameters and falls back to defaults', () => {
    expect(paramValue('pixelate', { size: 5 }, 'size')).toBe(effectDef('pixelate')!.params[0].max)
    expect(paramValue('pixelate', {}, 'size')).toBe(effectDef('pixelate')!.params[0].default)
  })
})

describe('integer hash (GPU/CPU shared)', () => {
  it('is the PCG hash with 32-bit wraparound', () => {
    // Reference values computed with uint32 arithmetic.
    expect(pcg(0)).toBe(129708002)
    expect(pcg(1)).toBe(2831084092)
    const h = hash3(10, 20, 30)
    expect(h).toBeGreaterThanOrEqual(0)
    expect(h).toBeLessThan(1)
    expect(hash3(10, 20, 30)).toBe(h)
    expect(hash3(10, 20, 31)).not.toBe(h)
  })
})

describe('CPU effect kernels', () => {
  const W = 48
  const H = 32
  it('every pixel effect changes the image, is deterministic and keeps it opaque', () => {
    const src = testImage(W, H)
    for (const d of EFFECTS) {
      // Body effects only draw where the layer is transparent; tested below on a cut-out shape.
      if (d.transform || d.type === 'body-outline' || d.type === 'body-aura' || d.type === 'body-offset' || d.type === 'body-dashed') continue
      const params: Record<string, number> = {}
      if (d.type === 'old-film' || d.type === 'glitch' || d.type === 'tv-static' || d.type === 'vhs') params.amount = 1
      const a = src.slice()
      applyLookCpu(a, W, H, look(d.type, params, 0.37))
      const b = src.slice()
      applyLookCpu(b, W, H, look(d.type, params, 0.37))
      expect(diff(a, b), `${d.type} deterministic`).toBe(0)
      expect(diff(a, src), `${d.type} changes pixels`).toBeGreaterThan(0.2)
      for (let i = 3; i < a.length; i += 4) expect(a[i]).toBe(255)
    }
  })

  it('animated effects change over time', () => {
    const src = testImage(W, H)
    for (const d of EFFECTS) {
      if (!d.animated || d.transform || d.type === 'body-aura') continue
      const a = src.slice()
      const b = src.slice()
      const params: Record<string, number> = d.type === 'glitch' ? { amount: 1 } : {}
      applyLookCpu(a, W, H, look(d.type, params, 0.1))
      applyLookCpu(b, W, H, look(d.type, params, 1.33))
      expect(diff(a, b), d.type).toBeGreaterThan(0.05)
    }
  })

  it('body effects draw a halo around the transparent edge of a cut-out and leave the subject alone', () => {
    // An opaque red disc on a fully transparent layer (like a person cutout).
    const cut = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4
        const inside = (x - 24) ** 2 + (y - 16) ** 2 < 64
        cut.set(inside ? [220, 30, 30, 255] : [0, 255, 0, 0], i)
      }
    const at = (d: Uint8ClampedArray, x: number, y: number) => Array.from(d.slice((y * W + x) * 4, (y * W + x) * 4 + 4))
    const outline = cut.slice()
    applyLookCpu(outline, W, H, look('body-outline', { hue: 190, width: 0.03, glow: 0 }))
    expect(at(outline, 24, 16)).toEqual([220, 30, 30, 255]) // subject untouched
    const ring = at(outline, 24 + 8, 16) // just outside the disc
    expect(ring[3]).toBeGreaterThan(200)
    expect(ring[2]).toBeGreaterThan(ring[0]) // cyan-ish outline
    expect(at(outline, 2, 2)[3]).toBe(0) // far away stays transparent
    const aura = cut.slice()
    applyLookCpu(aura, W, H, look('body-aura', { hue: 45, size: 0.1, intensity: 3, pulse: 0 }))
    expect(at(aura, 24, 16)).toEqual([220, 30, 30, 255])
    expect(at(aura, 24 + 9, 16)[3]).toBeGreaterThan(40)
    expect(at(aura, 24 + 9, 16)[3]).toBeLessThan(255)
    // Aura pulses over time.
    const a1 = cut.slice()
    const a2 = cut.slice()
    applyLookCpu(a1, W, H, look('body-aura', { size: 0.1, pulse: 1 }, 0))
    applyLookCpu(a2, W, H, look('body-aura', { size: 0.1, pulse: 1 }, 0.25))
    expect(diff(a1, a2)).toBeGreaterThan(0.05)
    // Silhouette fills the shape with the color and keeps its alpha.
    const sil = cut.slice()
    applyLookCpu(sil, W, H, look('silhouette', { hue: 0, brightness: 0, amount: 1 }))
    expect(at(sil, 24, 16)).toEqual([0, 0, 0, 255])
    expect(at(sil, 2, 2)[3]).toBe(0)
  })

  it('implements specific looks correctly', () => {
    const px = (type: Parameters<typeof createEffect>[0], params: Record<string, number> = {}) => {
      const d = new Uint8ClampedArray([200, 100, 50, 255])
      applyLookCpu(d, 1, 1, look(type, params))
      return Array.from(d)
    }
    const g = px('grayscale')
    expect(g[0]).toBe(g[1])
    expect(g[1]).toBe(g[2])
    expect(px('invert')).toEqual([55, 155, 205, 255])
    expect(px('grayscale', { amount: 0 })).toEqual([200, 100, 50, 255])
    expect(px('posterize', { levels: 2 })).toEqual([255, 0, 0, 255])
    expect(px('threshold', { level: 0.1, softness: 0 })).toEqual([255, 255, 255, 255])
    // Mirror: left half reflected onto the right.
    const img = testImage(W, H)
    applyLookCpu(img, W, H, look('mirror', { mode: 0 }))
    for (let y = 0; y < H; y += 7) for (let x = 0; x < W / 2; x += 5) expect(img[(y * W + x) * 4]).toBe(img[(y * W + (W - 1 - x)) * 4])
  })

  it('keeps transparency for colour effects and applies filters through the LUT', () => {
    const d = new Uint8ClampedArray([255, 0, 0, 128, 0, 0, 255, 0])
    applyLookCpu(d, 2, 1, look('sepia'))
    expect(d[3]).toBe(128)
    expect(d[7]).toBe(0)
    const mono = presetLut('mono')!
    const m = new Uint8ClampedArray([255, 0, 0, 255])
    applyLookCpu(m, 1, 1, { lut: mono, lutMix: 1, effects: [], time: 0 })
    expect(Math.abs(m[0] - m[1])).toBeLessThanOrEqual(1)
    const half = new Uint8ClampedArray([255, 0, 0, 255])
    applyLookCpu(half, 1, 1, { lut: mono, lutMix: 0.5, effects: [], time: 0 })
    expect(half[0]).toBeGreaterThan(m[0])
    expect(lookIsEmpty({ lut: mono, lutMix: 0, effects: [], time: 0 })).toBe(true)
  })

  it('skips transform-only and legacy effects in the pixel chain', () => {
    expect(pixelEffects([createEffect('shake'), createEffect('lut'), createEffect('sepia')]).map((e) => e.type)).toEqual(['sepia'])
  })
})

describe('LUTs', () => {
  it('round-trips .cube files and samples trilinearly', () => {
    const lut = buildLut((r, g, b) => [1 - r, g * 0.5, b], 5, 'Test')
    const parsed = parseCube(serializeCube(lut))
    expect(parsed.size).toBe(5)
    expect(parsed.title).toBe('Test')
    const o = [0, 0, 0]
    sampleLut(parsed, 0.3, 0.6, 0.9, o)
    expect(o[0]).toBeCloseTo(0.7, 4)
    expect(o[1]).toBeCloseTo(0.3, 4)
    expect(o[2]).toBeCloseTo(0.9, 4)
    sampleLut(identityLut(17), 0.123, 0.456, 0.789, o)
    expect(o.map((v) => +v.toFixed(4))).toEqual([0.123, 0.456, 0.789])
  })

  it('handles comments, DOMAIN and rejects bad files', () => {
    const text = `# comment\nTITLE "x"\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\nLUT_3D_SIZE 2\n0 0 0\n2 0 0\n0 2 0\n2 2 0\n0 0 2\n2 0 2\n0 2 2\n2 2 2\n`
    const l = parseCube(text)
    expect(Array.from(l.data.slice(3, 6))).toEqual([1, 0, 0])
    expect(() => parseCube('LUT_1D_SIZE 4\n0 0 0')).toThrow(LutParseError)
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n')).toThrow(/Expected 8/)
    expect(() => parseCube('hello')).toThrow(LutParseError)
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 x\n')).toThrow(/Bad number/)
  })

  it('bakes every built-in filter into a distinct, valid LUT', () => {
    expect(FILTER_PRESETS.length).toBeGreaterThanOrEqual(45)
    expect(new Set(FILTER_PRESETS.map((f) => f.id)).size).toBe(FILTER_PRESETS.length)
    const probe = [
      [0.8, 0.3, 0.2],
      [0.2, 0.5, 0.8],
      [0.5, 0.5, 0.5],
      [0.1, 0.1, 0.1]
    ]
    const signatures = new Set<string>()
    for (const f of FILTER_PRESETS) {
      const lut = presetLut(f.id, 9)!
      for (const v of lut.data) expect(v >= 0 && v <= 1).toBe(true)
      const o = [0, 0, 0]
      const sig = probe.map(([r, g, b]) => (sampleLut(lut, r, g, b, o), o.map((v) => v.toFixed(2)).join(','))).join('|')
      expect(sig, `${f.id} differs from identity`).not.toBe(probe.map((c) => c.map((v) => v.toFixed(2)).join(',')).join('|'))
      signatures.add(sig)
    }
    expect(signatures.size).toBe(FILTER_PRESETS.length)
    // B&W looks are neutral.
    const [r, g, b] = gradeColor(FILTER_PRESETS.find((f) => f.id === 'mono')!.grade, 0.9, 0.2, 0.4)
    expect(r).toBeCloseTo(g, 6)
    expect(g).toBeCloseTo(b, 6)
  })
})

describe('transitions', () => {
  const ALL = TRANSITIONS.map((t) => t.type)
  it('lists every transition type once', () => {
    expect(new Set(ALL).size).toBe(ALL.length)
    expect(ALL.length).toBe(58)
  })
  it('starts showing only the outgoing clip and ends showing only the incoming clip', () => {
    for (const type of ALL as TransitionType[]) {
      const end = transitionStyle(type, 1, 'to')
      expect(end.opacityMul, type).toBeCloseTo(1, 5)
      expect(end.offsetX, type).toBeCloseTo(0, 5)
      expect(end.offsetY, type).toBeCloseTo(0, 5)
      expect(end.scaleMul, type).toBeCloseTo(1, 5)
      expect(end.rotation, type).toBeCloseTo(0, 5)
      expect(end.tintAmount, type).toBeCloseTo(0, 5)
      if (end.shape) expect(end.shape.progress).toBe(1)
      expect(end.reveal).toEqual({ left: 0, top: 0, right: 1, bottom: 1 })
      const start = transitionStyle(type, 0, 'from')
      expect(start.opacityMul, type).toBeCloseTo(1, 5)
      expect(start.offsetX, type).toBeCloseTo(0, 5)
      expect(start.scaleMul, type).toBeCloseTo(1, 5)
      expect(start.tintAmount, type).toBeCloseTo(0, 5)
      const startTo = transitionStyle(type, 0, 'to')
      // Shader transitions keep both clips opaque; the kernel shows only A at 0 (tested below).
      if (startTo.shader) continue
      const hidden = startTo.opacityMul === 0 || Math.abs(startTo.offsetX) >= 1 || Math.abs(startTo.offsetY) >= 1 || startTo.reveal.left >= 1 || startTo.reveal.top >= 1 || startTo.reveal.right <= 0 || startTo.reveal.bottom <= 0 || startTo.shape?.progress === 0 || startTo.tintAmount >= 1
      expect(hidden, `${type}: incoming clip hidden at start`).toBe(true)
    }
  })
  it('delegates only the extended set', () => {
    const base = transitionStyle('cross-dissolve', 0.5, 'from')
    expect(extendedTransitionStyle(base, 'cross-dissolve', 0.5, true)).toBeNull()
    expect(extendedTransitionStyle(base, 'iris', 0.5, false)?.shape).toEqual({ kind: 'circle', progress: 0.5 })
    expect(transitionStyle('glitch', 0.5, 'to').effects.map((e) => e.type)).toEqual(['glitch', 'rgb-split'])
  })
})

describe('shader transitions', () => {
  const W = 48
  const H = 32
  const a = premultiply(testImage(W, H))
  // B: a different picture (inverted ramps).
  const bBytes = testImage(W, H)
  for (let i = 0; i < bBytes.length; i += 4) {
    bBytes[i] = 255 - bBytes[i]
    bBytes[i + 1] = 255 - bBytes[i + 1]
  }
  const b = premultiply(bBytes)
  const run = (type: (typeof SHADER_TRANSITION_TYPES)[number], p: number) => {
    const out = new Uint8ClampedArray(W * H * 4)
    blendTransitionCpu(type, a, b, W, H, p, out)
    return out
  }
  const meanDiff = (x: Uint8ClampedArray, y: Uint8ClampedArray) => {
    let s = 0
    for (let i = 0; i < x.length; i++) s += Math.abs(x[i] - y[i])
    return s / x.length
  }
  it('are listed, styled as shader blends, and have a kernel each', () => {
    expect(SHADER_TRANSITION_TYPES.length).toBeGreaterThanOrEqual(12)
    for (const type of SHADER_TRANSITION_TYPES) {
      expect(TRANSITIONS.some((t) => t.type === type), type).toBe(true)
      expect(TRANSITION_KERNELS[type].glsl, type).toContain('return')
      const s = transitionStyle(type, 0.3, 'to')
      expect(s.shader, type).toBe(true)
      expect(s.opacityMul).toBe(1)
    }
    expect(isShaderTransition('cross-dissolve')).toBe(false)
    expect(transitionStyle('cross-dissolve', 0.3, 'to').shader).toBe(false)
  })
  it('show exactly the outgoing clip at 0 and the incoming clip at 1', () => {
    for (const type of SHADER_TRANSITION_TYPES) {
      expect(meanDiff(run(type, 0), testImage(W, H)), `${type} at 0`).toBeLessThan(0.6)
      expect(meanDiff(run(type, 1), bBytes), `${type} at 1`).toBeLessThan(0.6)
    }
  })
  it('change the picture in the middle and keep it opaque', () => {
    for (const type of SHADER_TRANSITION_TYPES) {
      const mid = run(type, 0.5)
      expect(meanDiff(mid, testImage(W, H)), `${type} differs from A`).toBeGreaterThan(2)
      expect(meanDiff(mid, bBytes), `${type} differs from B`).toBeGreaterThan(2)
      for (let i = 3; i < mid.length; i += 4) expect(mid[i]).toBe(255)
    }
  })
  it('noise is smooth, deterministic and in range', () => {
    expect(vnoise(70.5, 66.25)).toBe(vnoise(70.5, 66.25))
    expect(Math.abs(vnoise(70.999999, 66) - vnoise(71, 66))).toBeLessThan(1e-4)
    for (let i = 0; i < 200; i++) {
      const n = fbm(64 + i * 0.37, 64 + i * 0.11)
      expect(n).toBeGreaterThanOrEqual(0)
      expect(n).toBeLessThanOrEqual(1)
    }
    expect(TRANSITION_GLSL_HEADER).toContain('float fbm(vec2 q)')
  })
})

describe('motion', () => {
  it('loop presets are periodic and neutral for none', () => {
    expect(loopMotion('none', 0.3, 1)).toEqual({ dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1 })
    for (const { preset } of LOOP_PRESETS) {
      if (preset === 'none' || preset === 'ken-burns' || preset === 'flicker') continue
      const a = loopMotion(preset, 0.25, 1)
      const b = loopMotion(preset, 2.25, 1)
      expect(a.scale).toBeCloseTo(b.scale, 6)
      expect(a.dy).toBeCloseTo(b.dy, 6)
      expect(((a.rotation % 360) + 360) % 360).toBeCloseTo(((b.rotation % 360) + 360) % 360, 4)
    }
    expect(loopMotion('spin', 0.5, 2).rotation).toBeCloseTo(90)
  })
  it('shake and zoom pulse move the layer in the resolver', () => {
    const p = baseProject()
    const clip = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 })) as ImageClip
    const before = resolveFrame(p, S(0.3)).layers[0].box
    addEffect(p, clip.id, 'shake')
    const after = resolveFrame(p, S(0.3)).layers[0].box
    expect(after.cx).not.toBeCloseTo(before.cx, 1)
    expect(after.rotation).not.toBe(0)
    const m = effectMotion([createEffect('zoom-pulse')], 0)
    expect(m.scale).toBeCloseTo(1 + 0.08)
    expect(resolveFrame(p, S(0.3)).layers[0].time).toBeCloseTo(0.3)
  })
  it('loop animation rotates via the resolver', () => {
    const p = baseProject()
    const clip = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 }))
    setLoopAnimation(p, clip.id, 'spin', S(4))
    expect(resolveFrame(p, S(1)).layers[0].box.rotation).toBeCloseTo(90)
    setLoopAnimation(p, clip.id, 'none')
    expect(resolveFrame(p, S(1)).layers[0].box.rotation).toBeCloseTo(0)
  })
})

describe('effect operations', () => {
  it('adds, edits, reorders and removes effects and filters', () => {
    const p = baseProject()
    const c = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    const a = addEffect(p, c.id, 'vignette')
    const b = addEffect(p, c.id, 'glitch')
    setEffectParam(p, c.id, a, 'amount', 5)
    const vis = (p.clips[c.id] as ImageClip).visual
    expect(vis.effects.find((e) => e.id === a)!.params.amount).toBe(1)
    moveEffect(p, c.id, b, -1)
    expect(vis.effects.map((e) => e.id)).toEqual([b, a])
    ;(p.clips[c.id] as ImageClip).keyframes[`visual.effects.${a}.amount`] = [{ id: 'k1', time: 0, value: 0.2, easing: 'linear' }]
    removeEffect(p, c.id, a)
    expect(vis.effects.map((e) => e.id)).toEqual([b])
    expect(Object.keys(p.clips[c.id].keyframes)).toEqual([])
    setFilter(p, c.id, 'teal-orange', 2)
    expect(vis.filter).toEqual({ presetId: 'teal-orange', intensity: 1 })
    setFilter(p, c.id, null)
    expect(vis.filter).toBeNull()
    expect(validateProject(p)).toEqual([])
    const audio = addClip(p, createClipForMedia(p.media.med_a, { trackId: p.tracks.find((t) => t.kind === 'audio')!.id, start: 0 }))
    expect(() => addEffect(p, audio.id, 'sepia')).toThrow()
  })

  it('finds the cut near the playhead and applies transitions there', () => {
    const p = baseProject()
    const tr = videoTrack(p)
    const a = addClip(p, createClipForMedia(p.media.med_v, { trackId: tr, start: 0 }))
    const b = addClip(p, createClipForMedia(p.media.med_v, { trackId: tr, start: S(10) }))
    const t = addClip(p, { ...createTextClip({ trackId: '', start: S(30) }), trackId: p.tracks.find((x) => x.kind === 'text')?.id ?? tr })
    expect(visualCuts(p)).toEqual([{ fromClipId: a.id, toClipId: b.id, time: S(10) }])
    expect(cutNear(p, S(10.5))?.toClipId).toBe(b.id)
    expect(cutNear(p, S(25))).toBeNull()
    expect(cutNear(p, S(25), a.id)?.fromClipId).toBe(a.id)
    expect(cutNear(p, S(10), t.id)).toBeNull()
    const id = applyTransitionNear(p, S(9.8), 'iris', S(1))
    expect(p.transitions[id]).toMatchObject({ type: 'iris', fromClipId: a.id, toClipId: b.id })
    applyTransitionNear(p, S(9.8), 'glitch', S(0.6))
    expect(Object.values(p.transitions)).toHaveLength(1)
    expect(Object.values(p.transitions)[0].type).toBe('glitch')
    expect(() => applyTransitionNear(p, S(40), 'spin', S(1))).toThrow(/back to back/)
    expect(validateProject(p)).toEqual([])
    // The resolver shapes the incoming clip mid-transition.
    const mid = resolveFrame(p, S(10))
    expect(mid.layers.map((l) => l.transition?.type)).toEqual(['glitch', 'glitch'])
  })
})
