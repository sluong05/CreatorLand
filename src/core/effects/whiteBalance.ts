/**
 * White balance eyedropper (CO-023): solve the Adjust temperature and tint so
 * that a picked source pixel comes out neutral (R = G = B) after the Adjust
 * stage. Temperature adds `0.1·T` to red and takes it from blue, tint takes
 * `0.1·N` from green (core/effects/adjust.ts), and the tone offsets after them
 * shift R, G and B equally, so the solution is closed-form: run every other
 * adjustment on the pixel, then
 *   T = (b − r) / 0.2,  N = (g − (r + b) / 2) / 0.1
 * clamped to the sliders' -1..1 range.
 */
import { adjustPixel, adjustValues } from './adjust'
import type { ColorAdjustments } from '../model/types'

export interface WhiteBalance {
  temperature: number
  tint: number
  /** False when the cast was too strong for the slider range (the result is clamped). */
  exact: boolean
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v))

/** Temperature / tint that neutralise source pixel `rgb` (0..1) given the clip's other adjustments. */
export function solveWhiteBalance(rgb: readonly number[], adjustments?: Partial<ColorAdjustments> | null): WhiteBalance {
  const a = adjustValues(adjustments)
  a.temperature = 0
  a.tint = 0
  const px = [rgb[0], rgb[1], rgb[2]]
  if (!px.every((v) => Number.isFinite(v))) return { temperature: 0, tint: 0, exact: false }
  adjustPixel(a, px)
  const T = (px[2] - px[0]) / 0.2
  const N = (px[1] - (px[0] + px[2]) / 2) / 0.1
  const temperature = clamp1(T)
  const tint = clamp1(N)
  return { temperature: round4(temperature), tint: round4(tint), exact: temperature === T && tint === N }
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4

/** Parse #rrggbb to 0..1 floats (null if malformed). */
export function hexToUnit(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
