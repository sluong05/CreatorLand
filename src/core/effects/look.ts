/**
 * A layer's "look": filter LUT + pixel effect chain, evaluated at one time.
 * Built from a resolved VisualLayer by `layerLook()`; rendered by the GPU
 * effect chain (renderer) or `applyLookCpu()` below. Order: imported LUT
 * slot, filter LUT, then effects in the clip's order (transition effects last).
 */
import type { EffectType } from '../model/types'
import { effectDef, paramValue } from './catalog'
import { KERNELS, hash3, type KernelEnv } from './kernels'
import { sampleLut, type Lut } from './lut'
import { MULTIPASS } from './blur'
import { makeSampler, runPassesCpu } from './passes'

export interface LookEffect {
  type: EffectType
  /** Parameters in catalog order, clamped (P0..P3 in the kernels). */
  P: number[]
}

export interface Look {
  /** The clip's imported LUT slot (`visual.lut`), applied before `lut`. */
  preLut?: Lut | null
  /** 0..1 */
  preLutMix?: number
  /** The filter (built-in look or legacy imported LUT in the filter slot). */
  lut: Lut | null
  /** 0..1 */
  lutMix: number
  effects: LookEffect[]
  /** Clip-local seconds (drives animated effects). */
  time: number
}

/** Effects that are drawn as pixel passes (excludes transform-only and unknown types). */
export function pixelEffects(effects: { type: EffectType; params: Record<string, number> }[]): LookEffect[] {
  const out: LookEffect[] = []
  for (const e of effects) {
    const def = effectDef(e.type)
    if (!def || def.transform || !hasPixelKernel(e.type)) continue
    out.push({ type: e.type, P: def.params.map((p) => paramValue(e.type, e.params, p.key)) })
  }
  return out
}

/** Whether `type` renders as a pixel pass (single-pass kernel or multi-pass blur/glow). */
export function hasPixelKernel(type: EffectType): boolean {
  return !!KERNELS[type] || !!MULTIPASS[type]
}

/**
 * Looks with smooth gradients (blur, glow) dither the final 8-bit write so
 * they don't band. Dither = (hash3(x, y, 0) - 0.5) / 255, identical on GPU/CPU.
 */
export function lookDithers(l: Look | null | undefined): boolean {
  // Edge refinement only reshapes alpha: no gradients to dither.
  return !!l && l.effects.some((e) => !!MULTIPASS[e.type] && e.type !== 'matte-refine')
}

export function lookIsEmpty(l: Look | null | undefined): boolean {
  return !l || ((!l.lut || l.lutMix <= 0) && (!l.preLut || !(l.preLutMix! > 0)) && l.effects.length === 0)
}

/** The look's LUT steps in order (imported LUT slot, then filter), skipping empty ones. */
export function lookLuts(l: Look): { lut: Lut; mix: number }[] {
  const out: { lut: Lut; mix: number }[] = []
  if (l.preLut && l.preLutMix! > 0) out.push({ lut: l.preLut, mix: Math.min(1, l.preLutMix!) })
  if (l.lut && l.lutMix > 0) out.push({ lut: l.lut, mix: Math.min(1, l.lutMix) })
  return out
}

/**
 * Apply a look in place to straight-alpha RGBA bytes (ImageData layout).
 * Pure; used by the CPU renderer and the unit tests.
 */
export function applyLookCpu(data: Uint8ClampedArray, w: number, h: number, look: Look): void {
  if (lookIsEmpty(look)) return
  const n = w * h
  let cur: Float32Array = new Float32Array(n * 4)
  for (let i = 0; i < n * 4; i++) cur[i] = data[i] / 255
  for (const { lut, mix: m } of lookLuts(look)) {
    const o = new Float32Array(3)
    for (let i = 0; i < n * 4; i += 4) {
      sampleLut(lut, cur[i], cur[i + 1], cur[i + 2], o)
      cur[i] += (o[0] - cur[i]) * m
      cur[i + 1] += (o[1] - cur[i + 1]) * m
      cur[i + 2] += (o[2] - cur[i + 2]) * m
    }
  }
  let next: Float32Array = look.effects.length ? new Float32Array(n * 4) : cur
  const o = new Float32Array(4)
  const tmp = [new Float32Array(4), new Float32Array(4)]
  for (const fx of look.effects) {
    const plan = MULTIPASS[fx.type]
    if (plan) {
      cur = runPassesCpu(plan(fx.P, w, h, look.time), cur, w, h)
      continue
    }
    const k = KERNELS[fx.type]
    if (!k) continue
    const env: KernelEnv = { w, h, ar: w / h, t: look.time, P: fx.P, S: makeSampler(cur, w, h) }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        k.cpu(env, x, y, o, tmp)
        const i = (y * w + x) * 4
        next[i] = o[0] < 0 ? 0 : o[0] > 1 ? 1 : o[0]
        next[i + 1] = o[1] < 0 ? 0 : o[1] > 1 ? 1 : o[1]
        next[i + 2] = o[2] < 0 ? 0 : o[2] > 1 ? 1 : o[2]
        next[i + 3] = o[3] < 0 ? 0 : o[3] > 1 ? 1 : o[3]
      }
    }
    const t = cur
    cur = next
    next = t
  }
  if (lookDithers(look)) {
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i += 4) {
        const d = hash3(x, y, 0) - 0.5
        data[i] = cur[i] * 255 + d
        data[i + 1] = cur[i + 1] * 255 + d
        data[i + 2] = cur[i + 2] * 255 + d
        data[i + 3] = cur[i + 3] * 255
      }
    return
  }
  for (let i = 0; i < n * 4; i++) data[i] = cur[i] * 255
}
