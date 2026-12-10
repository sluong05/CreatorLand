/**
 * Color grading tools: HSL per-hue controls, tone curves and lift/gamma/gain
 * color wheels (`VisualProps.color`).
 *
 * The math lives here twice, kept formula-for-formula identical: `GRADE_GLSL`
 * (spliced into the per-layer WebGL2 shader) and `applyGradePixel` (the CPU
 * fallback and unit tests). Everything that can be precomputed per layer
 * (wheel coefficients, the baked curve LUT, HSL table) is computed once in JS
 * by `gradeUniforms` and fed to both, so preview, export and the CPU path
 * agree.
 *
 * Order per pixel: wheels (lift, gain, gamma), curves (master then channel),
 * HSL (per-hue hue / saturation / lightness).
 */
import type { ColorCurves, ColorGrade, ColorWheel, CurvePoint, HslAdjust, HslHue } from '../model/types'

export const HSL_HUES: { key: HslHue; label: string; center: number; swatch: string }[] = [
  { key: 'red', label: 'Red', center: 0, swatch: '#ff3b30' },
  { key: 'orange', label: 'Orange', center: 30, swatch: '#ff9500' },
  { key: 'yellow', label: 'Yellow', center: 60, swatch: '#ffd60a' },
  { key: 'green', label: 'Green', center: 120, swatch: '#34c759' },
  { key: 'aqua', label: 'Aqua', center: 180, swatch: '#32d7e6' },
  { key: 'blue', label: 'Blue', center: 240, swatch: '#2f6bff' },
  { key: 'purple', label: 'Purple', center: 270, swatch: '#9b59ff' },
  { key: 'magenta', label: 'Magenta', center: 300, swatch: '#ff3bd4' }
]

export const CURVE_CHANNELS = ['master', 'red', 'green', 'blue'] as const
export type CurveChannel = (typeof CURVE_CHANNELS)[number]
export const WHEELS = ['lift', 'gamma', 'gain', 'offset'] as const
export type WheelKey = (typeof WHEELS)[number]

/** Max hue shift of the HSL tool at ±1, degrees. */
export const HSL_HUE_RANGE = 30
/** Curve LUT resolution (entries per channel). */
export const CURVE_LUT_SIZE = 256

const identityCurve = (): CurvePoint[] => [
  { x: 0, y: 0 },
  { x: 1, y: 1 }
]

export function createColorGrade(): ColorGrade {
  const hsl = {} as Record<HslHue, HslAdjust>
  for (const h of HSL_HUES) hsl[h.key] = { hue: 0, saturation: 0, lightness: 0 }
  return {
    hsl,
    curves: { master: identityCurve(), red: identityCurve(), green: identityCurve(), blue: identityCurve() },
    wheels: { lift: { x: 0, y: 0, luma: 0 }, gamma: { x: 0, y: 0, luma: 0 }, gain: { x: 0, y: 0, luma: 0 }, offset: { x: 0, y: 0, luma: 0 } }
  }
}

/** Every keyframable color path, e.g. 'visual.color.hsl.blue.saturation'. */
export const COLOR_ANIMATABLE_PATHS: string[] = [
  ...HSL_HUES.flatMap((h) => (['hue', 'saturation', 'lightness'] as const).map((f) => `visual.color.hsl.${h.key}.${f}`)),
  ...WHEELS.flatMap((w) => (['x', 'y', 'luma'] as const).map((f) => `visual.color.wheels.${w}.${f}`))
]

const EPS = 1e-4

export function curveIsIdentity(pts: readonly CurvePoint[] | undefined): boolean {
  if (!pts || pts.length === 0) return true
  return pts.every((p) => Math.abs(p.x - p.y) < EPS) && pts.length >= 2 && pts[0].x < EPS && pts[pts.length - 1].x > 1 - EPS
}

export function curvesAreIdentity(c: ColorCurves | undefined): boolean {
  return !c || CURVE_CHANNELS.every((k) => curveIsIdentity(c[k]))
}

export function hslIsNeutral(g: ColorGrade | undefined | null): boolean {
  if (!g?.hsl) return true
  return HSL_HUES.every((h) => {
    const a = g.hsl[h.key]
    return !a || (Math.abs(a.hue) < EPS && Math.abs(a.saturation) < EPS && Math.abs(a.lightness) < EPS)
  })
}

export function wheelIsNeutral(w: ColorWheel | undefined): boolean {
  return !w || (Math.abs(w.x) < EPS && Math.abs(w.y) < EPS && Math.abs(w.luma) < EPS)
}

export function wheelsAreNeutral(g: ColorGrade | undefined | null): boolean {
  return !g?.wheels || WHEELS.every((k) => wheelIsNeutral(g.wheels[k]))
}

/** True when the grade changes nothing (absent counts as neutral). */
export function gradeIsNeutral(g: ColorGrade | undefined | null): boolean {
  return !g || (hslIsNeutral(g) && wheelsAreNeutral(g) && curvesAreIdentity(g.curves))
}

// ---------------------------------------------------------------------------
// Curves
// ---------------------------------------------------------------------------

/** Sorted, clamped copy with endpoints guaranteed at x=0 and x=1. */
export function normalizeCurve(pts: readonly CurvePoint[] | undefined): CurvePoint[] {
  const src = (pts ?? [])
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) }))
    .sort((a, b) => a.x - b.x)
  // Drop points closer than 1/255 in x (keep the later one).
  const out: CurvePoint[] = []
  for (const p of src) {
    if (out.length && p.x - out[out.length - 1].x < 1 / 255) out[out.length - 1] = p
    else out.push(p)
  }
  if (!out.length) return identityCurve()
  // Missing endpoints extend the curve flat.
  if (out[0].x > 0) out.unshift({ x: 0, y: out[0].y })
  if (out[out.length - 1].x < 1) out.push({ x: 1, y: out[out.length - 1].y })
  return out
}

/**
 * Monotone cubic (Fritsch–Carlson) interpolation through the points: smooth,
 * and never overshoots between points, so a curve can't invert tones by itself.
 */
export function makeCurve(pts: readonly CurvePoint[] | undefined): (x: number) => number {
  const p = normalizeCurve(pts)
  const n = p.length
  if (n === 2 && p[0].y === 0 && p[1].y === 1) return (x) => (x < 0 ? 0 : x > 1 ? 1 : x)
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1].y - p[i].y) / Math.max(1e-6, p[i + 1].x - p[i].x))
  const m: number[] = new Array(n)
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  return (x: number) => {
    if (x <= p[0].x) return p[0].y
    if (x >= p[n - 1].x) return p[n - 1].y
    let i = 0
    while (i < n - 2 && x > p[i + 1].x) i++
    const h = p[i + 1].x - p[i].x
    const t = (x - p[i].x) / h
    const t2 = t * t
    const t3 = t2 * t
    const y = (2 * t3 - 3 * t2 + 1) * p[i].y + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1].y + (t3 - t2) * h * m[i + 1]
    return y < 0 ? 0 : y > 1 ? 1 : y
  }
}

const lutCache = new Map<string, Float32Array>()

/**
 * Bake the curves into an RGBA float table of CURVE_LUT_SIZE entries:
 * entry i (input i/(N-1)) holds red(master(x)), green(master(x)), blue(master(x)), 1.
 * Cached by content.
 */
export function bakeCurveLut(c: ColorCurves): { key: string; data: Float32Array } {
  const key = JSON.stringify([c.master, c.red, c.green, c.blue])
  let data = lutCache.get(key)
  if (!data) {
    const M = makeCurve(c.master)
    const R = makeCurve(c.red)
    const G = makeCurve(c.green)
    const B = makeCurve(c.blue)
    data = new Float32Array(CURVE_LUT_SIZE * 4)
    for (let i = 0; i < CURVE_LUT_SIZE; i++) {
      const m = M(i / (CURVE_LUT_SIZE - 1))
      data[i * 4] = R(m)
      data[i * 4 + 1] = G(m)
      data[i * 4 + 2] = B(m)
      data[i * 4 + 3] = 1
    }
    if (lutCache.size > 64) lutCache.clear()
    lutCache.set(key, data)
  }
  return { key, data }
}

// ---------------------------------------------------------------------------
// Wheels
// ---------------------------------------------------------------------------

/** Full-saturation RGB of a hue in degrees (HSV s=1 v=1). */
export function hueRgb(deg: number): [number, number, number] {
  const h = (((deg % 360) + 360) % 360) / 60
  const f = (k: number) => {
    const t = (k + h) % 6
    return 1 - Math.max(0, Math.min(1, Math.min(t, 4 - t)))
  }
  return [f(5), f(3), f(1)]
}

const LUMA = [0.2126, 0.7152, 0.0722]

/** Zero-luma chroma direction of a wheel puck, scaled by its strength (radius, capped at 1). */
export function wheelTint(w: ColorWheel): [number, number, number] {
  const amount = Math.min(1, Math.hypot(w.x, w.y))
  if (amount < 1e-6) return [0, 0, 0]
  const rgb = hueRgb((Math.atan2(w.y, w.x) * 180) / Math.PI)
  const l = rgb[0] * LUMA[0] + rgb[1] * LUMA[1] + rgb[2] * LUMA[2]
  return [(rgb[0] - l) * amount, (rgb[1] - l) * amount, (rgb[2] - l) * amount]
}

export interface WheelCoefficients {
  /** out = c + lift * (1 - c) */
  lift: [number, number, number]
  /** out *= gain */
  gain: [number, number, number]
  /** out = pow(out, gammaExp) */
  gammaExp: [number, number, number]
  /** out += offset (same delta at every level; CO-009) */
  offset: [number, number, number]
}

export function wheelCoefficients(g: ColorGrade): WheelCoefficients {
  const wl = g.wheels?.lift ?? { x: 0, y: 0, luma: 0 }
  const wm = g.wheels?.gamma ?? { x: 0, y: 0, luma: 0 }
  const wg = g.wheels?.gain ?? { x: 0, y: 0, luma: 0 }
  const tl = wheelTint(wl)
  const tm = wheelTint(wm)
  const tg = wheelTint(wg)
  const wo = g.wheels?.offset ?? { x: 0, y: 0, luma: 0 }
  const to = wheelTint(wo)
  const v3 = (f: (i: number) => number) => [f(0), f(1), f(2)] as [number, number, number]
  return {
    lift: v3((i) => 0.3 * tl[i] + 0.25 * wl.luma),
    gain: v3((i) => Math.max(0, 1 + 0.5 * tg[i] + 0.5 * wg.luma)),
    gammaExp: v3((i) => Math.pow(2, -(0.8 * tm[i] + 0.6 * wm.luma))),
    offset: v3((i) => 0.2 * to[i] + 0.2 * wo.luma)
  }
}

// ---------------------------------------------------------------------------
// Per-layer uniforms (shared by GPU and CPU)
// ---------------------------------------------------------------------------

export interface GradeUniforms {
  wheels: WheelCoefficients | null
  curves: { key: string; data: Float32Array } | null
  /** 8 × (hue, saturation, lightness), HSL_HUES order; null = HSL neutral. */
  hsl: Float32Array | null
  /** Skin tone protection of the HSL changes 0..1 (CO-022; set from the clip's adjustments). */
  skinProtect?: number
}

/** Precompute a grade for rendering, or null when it is neutral. */
export function gradeUniforms(g: ColorGrade | null | undefined): GradeUniforms | null {
  if (!g || gradeIsNeutral(g)) return null
  let hsl: Float32Array | null = null
  if (!hslIsNeutral(g)) {
    hsl = new Float32Array(24)
    HSL_HUES.forEach((h, i) => {
      const a = g.hsl[h.key]
      hsl![i * 3] = clampN(a?.hue ?? 0)
      hsl![i * 3 + 1] = clampN(a?.saturation ?? 0)
      hsl![i * 3 + 2] = clampN(a?.lightness ?? 0)
    })
  }
  return {
    wheels: wheelsAreNeutral(g) ? null : wheelCoefficients(g),
    curves: curvesAreIdentity(g.curves) ? null : bakeCurveLut(g.curves),
    hsl
  }
}

const clampN = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v)
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const HUE_CENTERS = HSL_HUES.map((h) => h.center)

function hue2rgb(p: number, q: number, t: number): number {
  if (t < 0) t += 1
  if (t > 1) t -= 1
  if (t < 1 / 6) return p + (q - p) * 6 * t
  if (t < 1 / 2) return q
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
  return p
}

/**
 * Grade one straight-alpha pixel (0..1, already clamped) in place: o = [r, g, b].
 * Mirrors GRADE_GLSL exactly.
 */
export function applyGradePixel(u: GradeUniforms, o: number[] | Float32Array): void {
  let r = o[0]
  let g = o[1]
  let b = o[2]
  if (u.wheels) {
    const { lift, gain, gammaExp, offset } = u.wheels
    r = Math.pow(Math.max(0, (r + lift[0] * (1 - r)) * gain[0]), gammaExp[0]) + offset[0]
    g = Math.pow(Math.max(0, (g + lift[1] * (1 - g)) * gain[1]), gammaExp[1]) + offset[1]
    b = Math.pow(Math.max(0, (b + lift[2] * (1 - b)) * gain[2]), gammaExp[2]) + offset[2]
    r = clamp01(r)
    g = clamp01(g)
    b = clamp01(b)
  }
  if (u.curves) {
    const d = u.curves.data
    const look = (v: number, ch: number) => {
      const x = v * (CURVE_LUT_SIZE - 1)
      const i0 = Math.min(CURVE_LUT_SIZE - 2, Math.floor(x))
      const f = x - i0
      return d[i0 * 4 + ch] + (d[(i0 + 1) * 4 + ch] - d[i0 * 4 + ch]) * f
    }
    r = look(r, 0)
    g = look(g, 1)
    b = look(b, 2)
  }
  if (u.hsl) {
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    const chroma = mx - mn
    const k = smoothstep(0, 0.1, chroma)
    if (k > 0) {
      let h: number
      if (mx === r) h = (g - b) / chroma + (g < b ? 6 : 0)
      else if (mx === g) h = (b - r) / chroma + 2
      else h = (r - g) / chroma + 4
      h *= 60
      // Tent weights between the two neighbouring hue centers.
      let i = 7
      for (let j = 0; j < 7; j++) if (h >= HUE_CENTERS[j] && h < HUE_CENTERS[j + 1]) i = j
      const c0 = HUE_CENTERS[i]
      const c1 = i === 7 ? 360 : HUE_CENTERS[i + 1]
      const t = (h - c0) / (c1 - c0)
      const j = (i + 1) % 8
      const H = u.hsl
      const sk = 1 - (u.skinProtect ?? 0) * skinWeight(r, g, b)
      const dh = (H[i * 3] * (1 - t) + H[j * 3] * t) * k * sk
      const ds = (H[i * 3 + 1] * (1 - t) + H[j * 3 + 1] * t) * k * sk
      const dl = (H[i * 3 + 2] * (1 - t) + H[j * 3 + 2] * t) * k * sk
      const l = (mx + mn) / 2
      let s = chroma / (1 - Math.abs(2 * l - 1) + 1e-6)
      let hh = (h + dh * HSL_HUE_RANGE) / 360
      hh -= Math.floor(hh)
      s = clamp01(s * (1 + ds))
      const l2 = clamp01(l + dl * 0.5 * (dl > 0 ? 1 - l : l))
      const q = l2 < 0.5 ? l2 * (1 + s) : l2 + s - l2 * s
      const p = 2 * l2 - q
      r = hue2rgb(p, q, hh + 1 / 3)
      g = hue2rgb(p, q, hh)
      b = hue2rgb(p, q, hh - 1 / 3)
    }
  }
  o[0] = clamp01(r)
  o[1] = clamp01(g)
  o[2] = clamp01(b)
}

/**
 * Skin tone weight 0..1 of a colour (CO-022): HSV hue about 8°–50°, moderate
 * saturation, not too dark. CPU twin of SKIN_GLSL `skinWeight`.
 */
export function skinWeight(r: number, g: number, b: number): number {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  if (d <= 1e-5 || mx <= 1e-5) return 0
  let h: number
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (mx === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h *= 60
  const s = d / mx
  return smoothstep(2, 10, h) * (1 - smoothstep(45, 58, h)) * smoothstep(0.08, 0.16, s) * (1 - smoothstep(0.62, 0.78, s)) * smoothstep(0.12, 0.25, mx)
}

export const SKIN_GLSL = `
float skinWeight(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float d = mx - mn;
  if (d <= 1e-5 || mx <= 1e-5) return 0.0;
  float h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  h *= 60.0;
  float s = d / mx;
  return smoothstep(2.0, 10.0, h) * (1.0 - smoothstep(45.0, 58.0, h)) * smoothstep(0.08, 0.16, s) * (1.0 - smoothstep(0.62, 0.78, s)) * smoothstep(0.12, 0.25, mx);
}
`

/**
 * GLSL for the per-layer shader. Declares its uniforms and
 * `vec3 colorGrade(vec3 c)` (input clamped 0..1). The host binds
 * `u_gradeCurve` (CURVE_LUT_SIZE×1 RGBA32F, NEAREST) when curves are on.
 */
export const GRADE_GLSL = `
uniform int u_gradeWheels, u_gradeCurves, u_gradeHsl;
uniform vec3 u_lift, u_gain, u_gammaExp, u_offset;
uniform float u_skinProt;
uniform sampler2D u_gradeCurve;
uniform vec3 u_hsl[8];
const float HUE_C[9] = float[9](${[...HUE_CENTERS, 360].map((v) => v.toFixed(1)).join(', ')});

float gradeHue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
float gradeCurveAt(float v, int ch) {
  float x = v * ${(CURVE_LUT_SIZE - 1).toFixed(1)};
  int i0 = min(${CURVE_LUT_SIZE - 2}, int(floor(x)));
  float f = x - float(i0);
  float a = texelFetch(u_gradeCurve, ivec2(i0, 0), 0)[ch];
  float b = texelFetch(u_gradeCurve, ivec2(i0 + 1, 0), 0)[ch];
  return a + (b - a) * f;
}
${SKIN_GLSL}
vec3 colorGrade(vec3 c) {
  if (u_gradeWheels == 1) {
    c = pow(max((c + u_lift * (1.0 - c)) * u_gain, vec3(0.0)), u_gammaExp) + u_offset;
    c = clamp(c, 0.0, 1.0);
  }
  if (u_gradeCurves == 1) {
    c = vec3(gradeCurveAt(c.r, 0), gradeCurveAt(c.g, 1), gradeCurveAt(c.b, 2));
  }
  if (u_gradeHsl == 1) {
    float mx = max(c.r, max(c.g, c.b));
    float mn = min(c.r, min(c.g, c.b));
    float chroma = mx - mn;
    float k = smoothstep(0.0, 0.1, chroma);
    if (k > 0.0) {
      float h;
      if (mx == c.r) h = (c.g - c.b) / chroma + (c.g < c.b ? 6.0 : 0.0);
      else if (mx == c.g) h = (c.b - c.r) / chroma + 2.0;
      else h = (c.r - c.g) / chroma + 4.0;
      h *= 60.0;
      int i = 7;
      for (int j = 0; j < 7; j++) if (h >= HUE_C[j] && h < HUE_C[j + 1]) i = j;
      float c0 = HUE_C[i];
      float c1 = HUE_C[i + 1];
      float t = (h - c0) / (c1 - c0);
      int j = (i + 1) % 8;
      vec3 d = (u_hsl[i] * (1.0 - t) + u_hsl[j] * t) * k * (1.0 - u_skinProt * skinWeight(c));
      float l = (mx + mn) / 2.0;
      float s = chroma / (1.0 - abs(2.0 * l - 1.0) + 1e-6);
      float hh = (h + d.x * ${HSL_HUE_RANGE.toFixed(1)}) / 360.0;
      hh -= floor(hh);
      s = clamp(s * (1.0 + d.y), 0.0, 1.0);
      float l2 = clamp(l + d.z * 0.5 * (d.z > 0.0 ? 1.0 - l : l), 0.0, 1.0);
      float q = l2 < 0.5 ? l2 * (1.0 + s) : l2 + s - l2 * s;
      float p = 2.0 * l2 - q;
      c = vec3(gradeHue2rgb(p, q, hh + 1.0 / 3.0), gradeHue2rgb(p, q, hh), gradeHue2rgb(p, q, hh - 1.0 / 3.0));
    }
  }
  return clamp(c, 0.0, 1.0);
}
`
