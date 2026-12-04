/**
 * Transition catalog (names for the UI) and the styles of the extended
 * transition set. The original eleven types are styled in
 * `composition/resolve.ts` (`transitionStyle`), which delegates the rest here.
 *
 * Styles only use what the shared compositor understands: opacity, offset,
 * scale, rotation, blur, rectangular or shaped reveal, color tint, and extra
 * pixel effects (pixelate, glitch, motion blur) that run through the same
 * effect chain as clip effects. So export matches preview automatically.
 */
import type { EffectType, TransitionType } from '../model/types'
import type { TransitionStyle } from '../composition/resolve'

export type TransitionCategory = 'basic' | 'slide' | 'wipe' | 'zoom' | 'shape' | 'fx'

export interface TransitionDef {
  type: TransitionType
  name: string
  category: TransitionCategory
}

export const TRANSITIONS: TransitionDef[] = [
  { type: 'cross-dissolve', name: 'Dissolve', category: 'basic' },
  { type: 'fade-black', name: 'Dip to Black', category: 'basic' },
  { type: 'fade-white', name: 'Dip to White', category: 'basic' },
  { type: 'flash', name: 'Flash', category: 'basic' },
  { type: 'blur', name: 'Blur', category: 'basic' },
  { type: 'slide-left', name: 'Slide Left', category: 'slide' },
  { type: 'slide-right', name: 'Slide Right', category: 'slide' },
  { type: 'slide-up', name: 'Slide Up', category: 'slide' },
  { type: 'slide-down', name: 'Slide Down', category: 'slide' },
  { type: 'push-left', name: 'Push Left', category: 'slide' },
  { type: 'push-right', name: 'Push Right', category: 'slide' },
  { type: 'push-up', name: 'Push Up', category: 'slide' },
  { type: 'push-down', name: 'Push Down', category: 'slide' },
  { type: 'whip-left', name: 'Whip Left', category: 'slide' },
  { type: 'whip-right', name: 'Whip Right', category: 'slide' },
  { type: 'wipe-left', name: 'Wipe Left', category: 'wipe' },
  { type: 'wipe-right', name: 'Wipe Right', category: 'wipe' },
  { type: 'wipe-up', name: 'Wipe Up', category: 'wipe' },
  { type: 'wipe-down', name: 'Wipe Down', category: 'wipe' },
  { type: 'diagonal', name: 'Diagonal Wipe', category: 'wipe' },
  { type: 'blinds', name: 'Blinds', category: 'wipe' },
  { type: 'clock', name: 'Clock Wipe', category: 'wipe' },
  { type: 'zoom', name: 'Zoom Through', category: 'zoom' },
  { type: 'zoom-in', name: 'Zoom In', category: 'zoom' },
  { type: 'zoom-out', name: 'Zoom Out', category: 'zoom' },
  { type: 'dissolve-zoom', name: 'Soft Zoom', category: 'zoom' },
  { type: 'spin', name: 'Spin', category: 'zoom' },
  { type: 'iris', name: 'Circle', category: 'shape' },
  { type: 'glitch', name: 'Glitch', category: 'fx' },
  { type: 'pixelate', name: 'Pixelate', category: 'fx' }
]

export const TRANSITION_CATEGORIES: { id: TransitionCategory; label: string }[] = [
  { id: 'basic', label: 'Basic' },
  { id: 'slide', label: 'Slide' },
  { id: 'wipe', label: 'Wipe' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'shape', label: 'Shape' },
  { id: 'fx', label: 'Effects' }
]

export function transitionName(type: TransitionType): string {
  return TRANSITIONS.find((t) => t.type === type)?.name ?? type
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)
const fx = (type: EffectType, params: Record<string, number>) => ({ type, params })

/**
 * Style for the extended types; null for types handled in resolve.ts.
 * `base` is the neutral style; `p` is 0..1 progress; `from` = outgoing clip.
 */
export function extendedTransitionStyle(base: TransitionStyle, type: TransitionType, p: number, from: boolean): TransitionStyle | null {
  const cutHalf = (b: TransitionStyle): TransitionStyle => ({ ...b, opacityMul: from ? (p < 0.5 ? 1 : 0) : p < 0.5 ? 0 : 1 })
  const bump = Math.sin(Math.PI * p)
  switch (type) {
    case 'slide-up':
      return from ? base : { ...base, offsetY: 1 - p }
    case 'slide-down':
      return from ? base : { ...base, offsetY: -(1 - p) }
    case 'push-up':
      return { ...base, offsetY: from ? -p : 1 - p }
    case 'push-down':
      return { ...base, offsetY: from ? p : -(1 - p) }
    case 'wipe-up':
      return from ? base : { ...base, reveal: { left: 0, top: 1 - p, right: 1, bottom: 1 } }
    case 'wipe-down':
      return from ? base : { ...base, reveal: { left: 0, top: 0, right: 1, bottom: p } }
    case 'zoom-in':
      return from ? { ...base, scaleMul: 1 + 0.4 * p, opacityMul: 1, blur: 0.01 * p } : { ...base, scaleMul: 0.8 + 0.2 * p, opacityMul: p }
    case 'zoom-out':
      return from ? { ...base, scaleMul: 1 - 0.4 * p, opacityMul: 1 } : { ...base, scaleMul: 1.25 - 0.25 * p, opacityMul: p }
    case 'dissolve-zoom':
      return from ? { ...base, scaleMul: 1 + 0.15 * p } : { ...base, scaleMul: 1.15 - 0.15 * p, opacityMul: p }
    case 'spin': {
      const e = easeInOut(p)
      return from
        ? // The incoming clip is drawn on top, so keep this one solid until the second half
          // (fading both at once dimmed the whole picture mid-spin).
          { ...base, rotation: e * 180, scaleMul: 1 - 0.6 * e, opacityMul: p < 0.5 ? 1 : 1 - easeInOut(2 * p - 1) }
        : { ...base, rotation: -(1 - e) * 180, scaleMul: 0.4 + 0.6 * e, opacityMul: e }
    }
    case 'iris':
      return from ? base : { ...base, shape: { kind: 'circle', progress: p } }
    case 'clock':
      return from ? base : { ...base, shape: { kind: 'clock', progress: p } }
    case 'diagonal':
      return from ? base : { ...base, shape: { kind: 'diagonal', progress: p } }
    case 'blinds':
      return from ? base : { ...base, shape: { kind: 'blinds', progress: p } }
    case 'flash': {
      const w = Math.pow(1 - Math.abs(2 * p - 1), 1.5)
      return { ...cutHalf(base), tintColor: '#ffffff', tintAmount: w }
    }
    case 'glitch':
      return { ...cutHalf(base), effects: [fx('glitch', { amount: Math.min(1, bump * 1.2), speed: 24 }), fx('rgb-split', { amount: 0.02 * bump, angle: 0 })] }
    case 'pixelate':
      return { ...cutHalf(base), effects: [fx('pixelate', { size: 0.0005 + 0.06 * bump })] }
    case 'whip-left':
    case 'whip-right': {
      const e = easeInOut(p)
      const dir = type === 'whip-left' ? -1 : 1
      return { ...base, offsetX: from ? dir * e : dir * (e - 1), effects: [fx('motion-blur', { length: 0.1 * bump, angle: 0 })] }
    }
    default:
      return null
  }
}
