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
  /** Steps of the Adjust stage that need neighbours (Clarity), run BEFORE the LUTs. */
  pre?: LookEffect[]
  /**
   * Filter before Adjust (CO-025): the LUT steps run in the base pixel pass
   * before the colour adjustments (`baseLuts`), not in the chain.
   */
  lutsFirst?: boolean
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
  return !!l && (l.effects.some((e) => !!MULTIPASS[e.type] && e.type !== 'matte-refine') || !!l.pre?.some((e) => !!MULTIPASS[e.type]))
}

export function lookIsEmpty(l: Look | null | undefined): boolean {
  return !l || ((!l.lut || l.lutMix <= 0) && (!l.preLut || !(l.preLutMix! > 0)) && l.effects.length === 0 && !l.pre?.length)
}

/** LUT steps the effect chain runs (none when they run in the base pass). */
export function chainLuts(l: Look): { lut: Lut; mix: number }[] {
  return l.lutsFirst ? [] : lookLuts(l)
}

/** LUT steps the base pixel pass runs before the colour adjustments (Filter before Adjust). */
export function baseLuts(l: Look | null | undefined): { lut: Lut; mix: number }[] {
  return l?.lutsFirst ? lookLuts(l) : []
}

/** Whether the effect chain has nothing to do (the base pass may still apply LUTs). */
export function chainIsEmpty(l: Look | null | undefined): boolean {
  return !l || (chainLuts(l).length === 0 && l.effects.length === 0 && !l.pre?.length)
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
  if (chainIsEmpty(look)) return
  const n = w * h
  let cur: Float32Array = new Float32Array(n * 4)
  for (let i = 0; i < n * 4; i++) cur[i] = data[i] / 255
  let next: Float32Array = look.effects.length || look.pre?.length ? new Float32Array(n * 4) : cur
  const o = new Float32Array(4)
  const tmp = [new Float32Array(4), new Float32Array(4)]
  const runFx = (fx: LookEffect) => {
    const plan = MULTIPASS[fx.type]
    if (plan) {
      cur = runPassesCpu(plan(fx.P, w, h, look.time), cur, w, h)
      return
    }
    const k = KERNELS[fx.type]
    if (!k) return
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
  for (const fx of look.pre ?? []) runFx(fx)
  for (const { lut, mix: m } of chainLuts(look)) {
    const o = new Float32Array(3)
    for (let i = 0; i < n * 4; i += 4) {
      sampleLut(lut, cur[i], cur[i + 1], cur[i + 2], o)
      cur[i] += (o[0] - cur[i]) * m
      cur[i + 1] += (o[1] - cur[i + 1]) * m
      cur[i + 2] += (o[2] - cur[i + 2]) * m
    }
  }
  for (const fx of look.effects) runFx(fx)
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
