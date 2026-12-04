/**
 * A layer's "look": filter LUT + pixel effect chain, evaluated at one time.
 * Built from a resolved VisualLayer by `layerLook()`; rendered by the GPU
 * effect chain (renderer) or `applyLookCpu()` below. Order: LUT first, then
 * effects in the clip's order (transition effects last).
 */
import type { EffectType } from '../model/types'
import { effectDef, paramValue } from './catalog'
import { KERNELS, type KernelEnv } from './kernels'
import { sampleLut, type Lut } from './lut'

export interface LookEffect {
  type: EffectType
  /** Parameters in catalog order, clamped (P0..P3 in the kernels). */
  P: number[]
}

export interface Look {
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
    if (!def || def.transform || !KERNELS[e.type]) continue
    out.push({ type: e.type, P: def.params.map((p) => paramValue(e.type, e.params, p.key)) })
  }
  return out
}

export function lookIsEmpty(l: Look | null | undefined): boolean {
  return !l || ((!l.lut || l.lutMix <= 0) && l.effects.length === 0)
}

/** Bilinear clamp-to-edge sampler over a float RGBA buffer (texel centers at i+0.5). */
function makeSampler(src: Float32Array, w: number, h: number) {
  return (u: number, v: number, o: Float32Array) => {
    let fx = u * w - 0.5
    let fy = v * h - 0.5
    if (fx < 0) fx = 0
    else if (fx > w - 1) fx = w - 1
    if (fy < 0) fy = 0
    else if (fy > h - 1) fy = h - 1
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = x0 + 1 < w ? x0 + 1 : x0
    const y1 = y0 + 1 < h ? y0 + 1 : y0
    const tx = fx - x0
    const ty = fy - y0
    const i00 = (y0 * w + x0) * 4
    const i10 = (y0 * w + x1) * 4
    const i01 = (y1 * w + x0) * 4
    const i11 = (y1 * w + x1) * 4
    for (let c = 0; c < 4; c++) {
      const a = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * tx
      const b = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * tx
      o[c] = a + (b - a) * ty
    }
  }
}

/**
 * Apply a look in place to straight-alpha RGBA bytes (ImageData layout).
 * Pure; used by the CPU renderer and the unit tests.
 */
export function applyLookCpu(data: Uint8ClampedArray, w: number, h: number, look: Look): void {
  if (lookIsEmpty(look)) return
  const n = w * h
  let cur = new Float32Array(n * 4)
  for (let i = 0; i < n * 4; i++) cur[i] = data[i] / 255
  if (look.lut && look.lutMix > 0) {
    const o = new Float32Array(3)
    const m = Math.min(1, look.lutMix)
    for (let i = 0; i < n * 4; i += 4) {
      sampleLut(look.lut, cur[i], cur[i + 1], cur[i + 2], o)
      cur[i] += (o[0] - cur[i]) * m
      cur[i + 1] += (o[1] - cur[i + 1]) * m
      cur[i + 2] += (o[2] - cur[i + 2]) * m
    }
  }
  let next = look.effects.length ? new Float32Array(n * 4) : cur
  const o = new Float32Array(4)
  const tmp = [new Float32Array(4), new Float32Array(4)]
  for (const fx of look.effects) {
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
  for (let i = 0; i < n * 4; i++) data[i] = cur[i] * 255
}
