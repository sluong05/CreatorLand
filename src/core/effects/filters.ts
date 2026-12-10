/**
 * Built-in filter looks. Each preset is a small, readable color grade that is
 * baked into a 3D LUT (`lut.ts`), so built-in filters and imported `.cube`
 * LUTs share one render path. All looks are original to CreatorLand.
 *
 * `FilterRef.intensity` mixes between the original and the graded color.
 */
import { buildLut, type Lut } from './lut'

export type FilterCategory = 'sport' | 'life' | 'film' | 'cinematic' | 'retro' | 'bw' | 'vivid' | 'mood' | 'food' | 'travel'

export interface Grade {
  /** Stops (-2..2). */
  exposure?: number
  /** S-curve strength (-1..1). */
  contrast?: number
  /** -1..1 (−1 = gray). */
  saturation?: number
  /** Boosts muted colors more than saturated ones (-1..1). */
  vibrance?: number
  /** Warm (+) / cool (−), -1..1. */
  temperature?: number
  /** Magenta (+) / green (−), -1..1. */
  tint?: number
  /** Raises the black point (matte/faded look), 0..0.3. */
  fade?: number
  /** Lowers the white point, 0..0.3. */
  crush?: number
  /** Per-channel lift/gamma/gain (neutral 0/1/1). */
  lift?: [number, number, number]
  gamma?: [number, number, number]
  gain?: [number, number, number]
  /** Split toning: hue (deg) and amount (0..1). */
  shadowTone?: [number, number]
  highlightTone?: [number, number]
  /** Rotate all hues (deg). */
  hueShift?: number
  /** Black & white with channel weights (r, g, b). */
  mono?: [number, number, number]
  /** Selectively desaturate everything except hues near this one: [hue, width deg]. */
  colorKeep?: [number, number]
}

export interface FilterPreset {
  id: string
  name: string
  category: FilterCategory
  grade: Grade
}

export const FILTER_CATEGORIES: { id: FilterCategory; label: string }[] = [
  { id: 'sport', label: 'Tennis & sport' },
  { id: 'life', label: 'Life' },
  { id: 'film', label: 'Film' },
  { id: 'cinematic', label: 'Cinematic' },
  { id: 'retro', label: 'Retro' },
  { id: 'bw', label: 'B&W' },
  { id: 'vivid', label: 'Vivid' },
  { id: 'mood', label: 'Mood' },
  { id: 'food', label: 'Food' },
  { id: 'travel', label: 'Travel' }
]

export const FILTER_PRESETS: FilterPreset[] = [
  // Tennis & sport: looks for court footage (blue hard courts, clay, grass, night sessions).
  { id: 'hard-court', name: 'Hard Court', category: 'sport', grade: { contrast: 0.18, vibrance: 0.3, temperature: -0.05, highlightTone: [40, 0.1], exposure: 0.03 } },
  { id: 'clay-court', name: 'Clay Court', category: 'sport', grade: { temperature: 0.15, saturation: 0.15, contrast: 0.15, shadowTone: [200, 0.12], highlightTone: [30, 0.12] } },
  { id: 'grass-court', name: 'Grass Court', category: 'sport', grade: { tint: -0.08, vibrance: 0.35, contrast: 0.12, gamma: [1.0, 0.97, 1.0], highlightTone: [55, 0.08] } },
  { id: 'night-session', name: 'Night Session', category: 'sport', grade: { exposure: 0.05, contrast: 0.3, temperature: -0.15, shadowTone: [215, 0.3], highlightTone: [45, 0.15], crush: 0.02 } },
  { id: 'broadcast', name: 'Broadcast', category: 'sport', grade: { contrast: 0.1, vibrance: 0.2, crush: 0.01, exposure: 0.03 } },
  { id: 'indoor-fix', name: 'Indoor Lights Fix', category: 'sport', grade: { temperature: -0.25, tint: -0.05, contrast: 0.1, vibrance: 0.15 } },
  { id: 'overcast-fix', name: 'Overcast Fix', category: 'sport', grade: { exposure: 0.15, contrast: 0.2, vibrance: 0.3, temperature: 0.1 } },
  { id: 'highlight-reel', name: 'Highlight Reel', category: 'sport', grade: { contrast: 0.35, saturation: 0.25, crush: 0.02, shadowTone: [200, 0.2], highlightTone: [35, 0.12] } },
  { id: 'ball-pop', name: 'Ball Pop', category: 'sport', grade: { colorKeep: [68, 36], contrast: 0.15 } },
  { id: 'golden-match', name: 'Golden Match', category: 'sport', grade: { temperature: 0.3, highlightTone: [40, 0.25], vibrance: 0.2, contrast: 0.1 } },
  // Life
  { id: 'clear', name: 'Clear', category: 'life', grade: { contrast: 0.12, vibrance: 0.25, exposure: 0.05 } },
  { id: 'soft-day', name: 'Soft Day', category: 'life', grade: { contrast: -0.1, fade: 0.04, temperature: 0.12, vibrance: 0.1 } },
  { id: 'peach', name: 'Peach', category: 'life', grade: { temperature: 0.2, tint: 0.12, fade: 0.03, highlightTone: [25, 0.15] } },
  { id: 'milk', name: 'Milk', category: 'life', grade: { exposure: 0.15, contrast: -0.2, saturation: -0.25, fade: 0.08 } },
  { id: 'fresh', name: 'Fresh', category: 'life', grade: { temperature: -0.1, vibrance: 0.3, contrast: 0.1, tint: -0.05 } },
  { id: 'glow-up', name: 'Glow Up', category: 'life', grade: { exposure: 0.12, contrast: -0.08, highlightTone: [35, 0.18], vibrance: 0.15 } },
  // Film
  { id: 'kodak-warm', name: 'Warm Stock', category: 'film', grade: { temperature: 0.18, contrast: 0.15, shadowTone: [200, 0.12], highlightTone: [40, 0.15], fade: 0.03 } },
  { id: 'fuji-green', name: 'Green Stock', category: 'film', grade: { tint: -0.12, contrast: 0.1, shadowTone: [160, 0.18], saturation: -0.08 } },
  { id: 'portra', name: 'Portrait Film', category: 'film', grade: { temperature: 0.1, saturation: -0.12, contrast: 0.05, fade: 0.05, highlightTone: [30, 0.1] } },
  { id: 'expired', name: 'Expired', category: 'film', grade: { tint: 0.15, fade: 0.12, saturation: -0.2, shadowTone: [280, 0.15], highlightTone: [55, 0.2] } },
  { id: 'cross', name: 'Cross Process', category: 'film', grade: { contrast: 0.25, gamma: [0.9, 1.0, 1.25], gain: [1.05, 1.08, 0.88], saturation: 0.2 } },
  { id: 'slide', name: 'Slide Film', category: 'film', grade: { contrast: 0.3, saturation: 0.3, crush: 0.02, shadowTone: [220, 0.1] } },
  // Cinematic
  { id: 'teal-orange', name: 'Teal & Orange', category: 'cinematic', grade: { contrast: 0.2, shadowTone: [190, 0.35], highlightTone: [30, 0.3], saturation: 0.05 } },
  { id: 'noir-blue', name: 'Midnight', category: 'cinematic', grade: { exposure: -0.2, temperature: -0.35, contrast: 0.25, saturation: -0.3 } },
  { id: 'blockbuster', name: 'Blockbuster', category: 'cinematic', grade: { contrast: 0.35, shadowTone: [200, 0.25], highlightTone: [38, 0.2], vibrance: 0.15, crush: 0.03 } },
  { id: 'desert', name: 'Desert', category: 'cinematic', grade: { temperature: 0.35, tint: 0.05, contrast: 0.15, saturation: -0.1, highlightTone: [40, 0.25] } },
  { id: 'arctic', name: 'Arctic', category: 'cinematic', grade: { temperature: -0.3, exposure: 0.08, saturation: -0.15, contrast: 0.1 } },
  { id: 'bleach', name: 'Bleach Bypass', category: 'cinematic', grade: { contrast: 0.4, saturation: -0.55, crush: 0.02 } },
  { id: 'matrix', name: 'Code Green', category: 'cinematic', grade: { tint: -0.3, gamma: [1.1, 0.92, 1.1], contrast: 0.2, saturation: -0.2 } },
  // Retro
  { id: 'seventies', name: '1970s', category: 'retro', grade: { temperature: 0.3, fade: 0.1, saturation: -0.15, highlightTone: [45, 0.25], shadowTone: [20, 0.15] } },
  { id: 'polaroid', name: 'Instant', category: 'retro', grade: { fade: 0.1, contrast: 0.05, shadowTone: [190, 0.15], highlightTone: [50, 0.15], crush: 0.05 } },
  { id: 'vhs-tone', name: 'Home Video', category: 'retro', grade: { saturation: 0.2, tint: 0.08, fade: 0.06, gamma: [1.0, 1.05, 0.9] } },
  { id: 'faded', name: 'Faded', category: 'retro', grade: { fade: 0.16, contrast: -0.2, saturation: -0.25 } },
  { id: 'lomo', name: 'Toy Camera', category: 'retro', grade: { contrast: 0.4, saturation: 0.35, gain: [1.05, 1.0, 0.9], shadowTone: [240, 0.15] } },
  // B&W
  { id: 'mono', name: 'Mono', category: 'bw', grade: { mono: [0.2126, 0.7152, 0.0722] } },
  { id: 'mono-contrast', name: 'Ink', category: 'bw', grade: { mono: [0.3, 0.6, 0.1], contrast: 0.45 } },
  { id: 'mono-soft', name: 'Silver', category: 'bw', grade: { mono: [0.25, 0.65, 0.1], contrast: -0.1, fade: 0.08 } },
  { id: 'mono-red', name: 'Red Filter B&W', category: 'bw', grade: { mono: [0.7, 0.3, 0.0], contrast: 0.2 } },
  { id: 'sepia-tone', name: 'Antique', category: 'bw', grade: { mono: [0.3, 0.59, 0.11], shadowTone: [25, 0.35], highlightTone: [40, 0.3], fade: 0.05 } },
  { id: 'cyanotype', name: 'Cyanotype', category: 'bw', grade: { mono: [0.3, 0.59, 0.11], shadowTone: [210, 0.6], highlightTone: [195, 0.25] } },
  // Vivid
  { id: 'pop', name: 'Pop', category: 'vivid', grade: { saturation: 0.4, contrast: 0.2 } },
  { id: 'neon', name: 'Neon Night', category: 'vivid', grade: { saturation: 0.45, tint: 0.2, shadowTone: [270, 0.3], highlightTone: [320, 0.2], contrast: 0.2 } },
  { id: 'candy', name: 'Candy', category: 'vivid', grade: { vibrance: 0.5, tint: 0.12, exposure: 0.1, contrast: 0.05 } },
  { id: 'hdr', name: 'Punchy', category: 'vivid', grade: { contrast: 0.3, vibrance: 0.45, crush: 0.01 } },
  { id: 'red-keep', name: 'Red Pop', category: 'vivid', grade: { colorKeep: [0, 40], contrast: 0.15 } },
  // Mood
  { id: 'moody', name: 'Moody', category: 'mood', grade: { exposure: -0.15, contrast: 0.2, saturation: -0.3, shadowTone: [210, 0.2], fade: 0.04 } },
  { id: 'dream', name: 'Dreamy', category: 'mood', grade: { exposure: 0.15, contrast: -0.25, tint: 0.1, highlightTone: [300, 0.15], fade: 0.06 } },
  { id: 'sunset', name: 'Golden Hour', category: 'mood', grade: { temperature: 0.4, tint: 0.08, highlightTone: [35, 0.3], vibrance: 0.2 } },
  { id: 'rainy', name: 'Rainy Day', category: 'mood', grade: { temperature: -0.2, saturation: -0.35, contrast: -0.05, fade: 0.08 } },
  { id: 'horror', name: 'Dread', category: 'mood', grade: { exposure: -0.25, saturation: -0.5, tint: -0.15, contrast: 0.3 } },
  { id: 'purple-haze', name: 'Purple Haze', category: 'mood', grade: { hueShift: -15, tint: 0.2, shadowTone: [275, 0.35], fade: 0.06 } },
  // Food
  { id: 'tasty', name: 'Tasty', category: 'food', grade: { temperature: 0.15, vibrance: 0.35, contrast: 0.12, exposure: 0.05 } },
  { id: 'brunch', name: 'Brunch', category: 'food', grade: { exposure: 0.15, temperature: 0.1, contrast: -0.05, vibrance: 0.2 } },
  { id: 'bakery', name: 'Bakery', category: 'food', grade: { temperature: 0.25, tint: 0.05, fade: 0.05, saturation: 0.1 } },
  // Travel
  { id: 'tropical', name: 'Tropical', category: 'travel', grade: { vibrance: 0.4, temperature: -0.05, hueShift: 5, contrast: 0.15 } },
  { id: 'alpine', name: 'Alpine', category: 'travel', grade: { temperature: -0.15, contrast: 0.2, vibrance: 0.2, exposure: 0.05 } },
  { id: 'city-lights', name: 'City Lights', category: 'travel', grade: { contrast: 0.25, shadowTone: [220, 0.25], highlightTone: [45, 0.2], saturation: 0.1 } },
  { id: 'safari', name: 'Safari', category: 'travel', grade: { temperature: 0.3, saturation: -0.05, contrast: 0.15, gamma: [0.95, 1.0, 1.1] } }
]

const BY_ID = new Map(FILTER_PRESETS.map((f) => [f.id, f]))

export function filterPreset(id: string): FilterPreset | undefined {
  return BY_ID.get(id)
}

export const USER_LUT_PREFIX = 'user:'

export function isUserLut(presetId: string): boolean {
  return presetId.startsWith(USER_LUT_PREFIX)
}

// ---------------------------------------------------------------------------
// Grade math
// ---------------------------------------------------------------------------

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** Fully saturated RGB for a hue in degrees. */
export function hueRgb(deg: number): [number, number, number] {
  const h = (((deg % 360) + 360) % 360) / 60
  const x = 1 - Math.abs((h % 2) - 1)
  if (h < 1) return [1, x, 0]
  if (h < 2) return [x, 1, 0]
  if (h < 3) return [0, 1, x]
  if (h < 4) return [0, x, 1]
  if (h < 5) return [x, 0, 1]
  return [1, 0, x]
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  let h = 0
  if (d > 1e-6) {
    if (mx === r) h = 60 * (((g - b) / d) % 6)
    else if (mx === g) h = 60 * ((b - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  if (h < 0) h += 360
  return [h, mx > 0 ? d / mx : 0, mx]
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const [r, g, b] = hueRgb(h)
  return [v * (1 - s + s * r), v * (1 - s + s * g), v * (1 - s + s * b)]
}

/** Apply a grade to one color (0..1 in, 0..1 out). */
export function gradeColor(gr: Grade, r: number, g: number, b: number): [number, number, number] {
  if (gr.exposure) {
    const k = Math.pow(2, gr.exposure)
    r *= k
    g *= k
    b *= k
  }
  if (gr.mono) {
    const [wr, wg, wb] = gr.mono
    const y = clamp01(r * wr + g * wg + b * wb)
    r = g = b = y
  }
  if (gr.hueShift) {
    const [h, s, v] = rgbToHsv(clamp01(r), clamp01(g), clamp01(b))
    ;[r, g, b] = hsvToRgb(h + gr.hueShift, s, v)
  }
  if (gr.temperature) {
    r += gr.temperature * 0.12
    b -= gr.temperature * 0.12
  }
  if (gr.tint) {
    r += gr.tint * 0.04
    g -= gr.tint * 0.1
    b += gr.tint * 0.04
  }
  if (gr.lift || gr.gamma || gr.gain) {
    const lift = gr.lift ?? [0, 0, 0]
    const gam = gr.gamma ?? [1, 1, 1]
    const gain = gr.gain ?? [1, 1, 1]
    const f = (v: number, i: number) => Math.pow(clamp01(v * gain[i] + lift[i] * (1 - v)), 1 / gam[i])
    r = f(r, 0)
    g = f(g, 1)
    b = f(b, 2)
  }
  if (gr.contrast) {
    // Smooth S-curve around mid gray, strength −1..1.
    const k = gr.contrast
    const s = (v: number) => {
      v = clamp01(v)
      const curve = v < 0.5 ? 2 * v * v : 1 - 2 * (1 - v) * (1 - v)
      return k >= 0 ? v + (curve - v) * k * 1.6 : v + (0.5 - v) * -k * 0.6
    }
    r = s(r)
    g = s(g)
    b = s(b)
  }
  if (gr.saturation || gr.vibrance) {
    const y = luma(r, g, b)
    let k = 1 + (gr.saturation ?? 0)
    if (gr.vibrance) {
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      const sat = mx > 0 ? (mx - mn) / mx : 0
      k += gr.vibrance * (1 - sat)
    }
    r = y + (r - y) * k
    g = y + (g - y) * k
    b = y + (b - y) * k
  }
  if (gr.colorKeep) {
    const [keepHue, width] = gr.colorKeep
    const [h, s] = rgbToHsv(clamp01(r), clamp01(g), clamp01(b))
    let dh = Math.abs(h - keepHue) % 360
    if (dh > 180) dh = 360 - dh
    const keep = s > 0.15 ? 1 - Math.min(1, Math.max(0, (dh - width * 0.5) / (width * 0.5))) : 0
    const y = luma(r, g, b)
    r = y + (r - y) * keep
    g = y + (g - y) * keep
    b = y + (b - y) * keep
  }
  if (gr.shadowTone || gr.highlightTone) {
    const y = clamp01(luma(r, g, b))
    if (gr.shadowTone) {
      const [hr, hg, hb] = hueRgb(gr.shadowTone[0])
      const w = gr.shadowTone[1] * (1 - y) * (1 - y) * 0.5
      r += (hr - 0.5) * w
      g += (hg - 0.5) * w
      b += (hb - 0.5) * w
    }
    if (gr.highlightTone) {
      const [hr, hg, hb] = hueRgb(gr.highlightTone[0])
      const w = gr.highlightTone[1] * y * y * 0.5
      r += (hr - 0.5) * w
      g += (hg - 0.5) * w
      b += (hb - 0.5) * w
    }
  }
  if (gr.fade || gr.crush) {
    const lo = gr.fade ?? 0
    const hi = 1 - (gr.crush ?? 0)
    r = lo + clamp01(r) * (hi - lo)
    g = lo + clamp01(g) * (hi - lo)
    b = lo + clamp01(b) * (hi - lo)
  }
  return [clamp01(r), clamp01(g), clamp01(b)]
}

const lutCache = new Map<string, Lut>()

/** The baked LUT for a built-in preset (cached). Null for unknown ids. */
export function presetLut(id: string, size = 25): Lut | null {
  const key = `${id}@${size}`
  const hit = lutCache.get(key)
  if (hit) return hit
  const p = filterPreset(id)
  if (!p) return null
  const lut = buildLut((r, g, b) => gradeColor(p.grade, r, g, b), size, p.name)
  lutCache.set(key, lut)
  return lut
}
