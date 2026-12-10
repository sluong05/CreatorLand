/**
 * Saved colour presets ("My presets", CO-015): a clip's Adjust values, colour
 * grade (HSL / curves / wheels), imported LUT and filter, stored by the main
 * process in the app data folder (main/color/presetStore.ts) so they work in
 * every project. Values are captured at one moment (keyframes evaluated);
 * applying a preset sets exactly those values (removing keyframes on them)
 * in one undo step, so the clip renders identical pixels.
 */
import { ADJUSTMENTS } from '../animation/properties'
import { evaluateProperty } from '../model/keyframes'
import type { Micros } from '../model/time'
import type { ColorAdjustments, ColorGrade, CurvePoint, FilterRef, VisualClip } from '../model/types'
import { COLOR_ANIMATABLE_PATHS, CURVE_CHANNELS, createColorGrade, HSL_HUES, normalizeCurve, WHEELS } from './colorGrade'

export interface ColorPreset {
  id: string
  name: string
  createdAt?: string
  /** Every Adjust slider (absent keys = 0). */
  adjustments: Partial<ColorAdjustments>
  color: ColorGrade
  filter: FilterRef | null
  lut: FilterRef | null
}

export const MAX_PRESET_NAME = 80

const num = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0)

function parseRef(v: unknown): FilterRef | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  if (typeof r.presetId !== 'string' || !r.presetId || r.presetId.length > 600) return null
  return { presetId: r.presetId, intensity: num(r.intensity, 0, 1) }
}

function parseGrade(v: unknown): ColorGrade {
  const g = createColorGrade()
  if (!v || typeof v !== 'object') return g
  const src = v as { hsl?: Record<string, Record<string, unknown>>; curves?: Record<string, unknown>; wheels?: Record<string, Record<string, unknown>> }
  for (const h of HSL_HUES) {
    const a = src.hsl?.[h.key]
    if (a && typeof a === 'object') g.hsl[h.key] = { hue: num(a.hue, -1, 1), saturation: num(a.saturation, -1, 1), lightness: num(a.lightness, -1, 1) }
  }
  for (const ch of CURVE_CHANNELS) {
    const pts = src.curves?.[ch]
    if (Array.isArray(pts) && pts.length <= 64)
      g.curves[ch] = normalizeCurve(pts.filter((p): p is CurvePoint => !!p && typeof p === 'object').map((p) => ({ x: Number(p.x), y: Number(p.y) })))
  }
  for (const w of WHEELS) {
    const a = src.wheels?.[w]
    if (a && typeof a === 'object') {
      let x = num(a.x, -1, 1)
      let y = num(a.y, -1, 1)
      const r = Math.hypot(x, y)
      if (r > 1) {
        x /= r
        y /= r
      }
      g.wheels[w] = { x, y, luma: num(a.luma, -1, 1) }
    }
  }
  return g
}

/** Validate untrusted JSON (file on disk, IPC). Null when it is not a preset. */
export function parseColorPreset(input: unknown): ColorPreset | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Record<string, unknown>
  if (typeof o.id !== 'string' || !/^[\w-]{1,64}$/.test(o.id)) return null
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, MAX_PRESET_NAME) : ''
  if (!name) return null
  const adjustments: Partial<ColorAdjustments> = {}
  const a = (o.adjustments && typeof o.adjustments === 'object' ? o.adjustments : {}) as Record<string, unknown>
  for (const d of ADJUSTMENTS) adjustments[d.key as keyof ColorAdjustments] = num(a[d.key], d.min, d.max)
  return {
    id: o.id,
    name,
    createdAt: typeof o.createdAt === 'string' ? o.createdAt.slice(0, 40) : undefined,
    adjustments,
    color: parseGrade(o.color),
    filter: parseRef(o.filter),
    lut: parseRef(o.lut)
  }
}

/** Capture a clip's colour settings at clip-local time `local` (keyframes evaluated). */
export function presetFromClip(clip: VisualClip, name: string, id: string, local: Micros = 0): ColorPreset {
  const t = Math.min(Math.max(0, local), Math.max(0, clip.duration - 1))
  const adjustments: Partial<ColorAdjustments> = {}
  for (const d of ADJUSTMENTS) adjustments[d.key as keyof ColorAdjustments] = evaluateProperty(clip, `visual.adjustments.${d.key}`, t) ?? 0
  const color = createColorGrade()
  const base = clip.visual.color
  if (base?.curves) for (const ch of CURVE_CHANNELS) color.curves[ch] = normalizeCurve(base.curves[ch])
  for (const h of HSL_HUES)
    for (const f of ['hue', 'saturation', 'lightness'] as const) color.hsl[h.key][f] = evaluateProperty(clip, `visual.color.hsl.${h.key}.${f}`, t) ?? 0
  for (const w of WHEELS) for (const f of ['x', 'y', 'luma'] as const) (color.wheels[w] ??= { x: 0, y: 0, luma: 0 })[f] = evaluateProperty(clip, `visual.color.wheels.${w}.${f}`, t) ?? 0
  return parseColorPreset({
    id,
    name: name.trim() || 'Preset',
    createdAt: new Date().toISOString(),
    adjustments,
    color,
    filter: clip.visual.filter,
    lut: clip.visual.lut ?? null
  })!
}

/** Set the clip's colour settings to the preset's (removes keyframes on those properties). Mutates `clip` (use in a recipe). */
export function applyColorPreset(clip: VisualClip, preset: ColorPreset): void {
  const adj = clip.visual.adjustments as unknown as Record<string, number>
  for (const d of ADJUSTMENTS) {
    adj[d.key] = preset.adjustments[d.key as keyof ColorAdjustments] ?? 0
    delete clip.keyframes[`visual.adjustments.${d.key}`]
  }
  for (const p of COLOR_ANIMATABLE_PATHS) delete clip.keyframes[p]
  clip.visual.color = structuredClone(preset.color)
  clip.visual.filter = preset.filter ? { ...preset.filter } : null
  clip.visual.lut = preset.lut ? { ...preset.lut } : null
}
