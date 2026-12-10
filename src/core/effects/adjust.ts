/**
 * The basic colour adjustments of the per-layer pixel pass (Adjust section),
 * as a pure per-pixel function. This is the CPU twin of the "Colour
 * adjustments" block in the WebGL2 shader (renderer
 * `features/preview/render/layerProcessor.ts` FRAG): keep the two formula for
 * formula identical (the e2e compares GPU and CPU renders). Auto adjust and
 * colour match also use it to predict what a set of slider values does.
 *
 * Order: exposure, brightness, contrast, saturation, vibrance, temperature,
 * tint, then highlights / shadows / whites / blacks / brilliance (tone
 * offsets keyed on the luma after white balance; brilliance lifts shadows and
 * low mids and eases bright tones down). Clarity is not per pixel: it is a
 * look step (core/effects/blur.ts `clarity`). Output is NOT clamped (the grade and the
 * final write clamp).
 */
import type { ColorAdjustments } from '../model/types'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** Colour-relevant adjustment values with absent fields as 0. */
export interface AdjustValues {
  exposure: number
  brightness: number
  contrast: number
  saturation: number
  vibrance: number
  temperature: number
  tint: number
  highlights: number
  shadows: number
  whites: number
  blacks: number
  brilliance: number
}

export function adjustValues(a: Partial<ColorAdjustments> | null | undefined): AdjustValues {
  const v = (k: keyof ColorAdjustments) => {
    const x = a?.[k]
    return typeof x === 'number' && Number.isFinite(x) ? x : 0
  }
  return {
    exposure: v('exposure'),
    brightness: v('brightness'),
    contrast: v('contrast'),
    saturation: v('saturation'),
    vibrance: v('vibrance'),
    temperature: v('temperature'),
    tint: v('tint'),
    highlights: v('highlights'),
    shadows: v('shadows'),
    whites: v('whites'),
    blacks: v('blacks'),
    brilliance: v('brilliance')
  }
}

/** Apply the adjustments to one pixel (0..1 floats) in place. `expo` = 2^(exposure·2), hoisted by callers. */
export function adjustPixel(a: AdjustValues, px: number[] | Float32Array, expo = Math.pow(2, a.exposure * 2)): void {
  let r = px[0] * expo + a.brightness * 0.3
  let g = px[1] * expo + a.brightness * 0.3
  let b = px[2] * expo + a.brightness * 0.3
  r = (r - 0.5) * (1 + a.contrast) + 0.5
  g = (g - 0.5) * (1 + a.contrast) + 0.5
  b = (b - 0.5) * (1 + a.contrast) + 0.5
  let l = luma(r, g, b)
  r = l + (r - l) * (1 + a.saturation)
  g = l + (g - l) * (1 + a.saturation)
  b = l + (b - l) * (1 + a.saturation)
  if (a.vibrance !== 0) {
    const qr = clamp01(r)
    const qg = clamp01(g)
    const qb = clamp01(b)
    const mx = Math.max(qr, qg, qb)
    const sv = mx > 0 ? (mx - Math.min(qr, qg, qb)) / mx : 0
    const kv = 1 + a.vibrance * (1 - sv)
    r = l + (r - l) * kv
    g = l + (g - l) * kv
    b = l + (b - l) * kv
  }
  r += a.temperature * 0.1
  b -= a.temperature * 0.1
  g -= a.tint * 0.1
  l = luma(clamp01(r), clamp01(g), clamp01(b))
  const wW = smoothstep(0.6, 1, l)
  const wB = 1 - smoothstep(0, 0.4, l)
  const tone =
    a.highlights * 0.25 * smoothstep(0.5, 1, l) + a.shadows * 0.25 * (1 - smoothstep(0, 0.5, l)) + a.whites * 0.15 * wW * wW + a.blacks * 0.15 * wB * wB +
    a.brilliance * 0.6 * l * (1 - l) * (1 - 1.6 * l)
  px[0] = r + tone
  px[1] = g + tone
  px[2] = b + tone
}
