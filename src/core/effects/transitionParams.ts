/**
 * TR-016 / TR-017: per-transition options. `params.color` recolours dips and
 * flashes ("Dip to colour"), `params.strength` scales blur and zoom amounts,
 * and `easing` reshapes the progress curve before the style is computed (so
 * shader transitions follow it too). Shared by preview and export via the
 * resolver.
 */
import type { Transition, TransitionEasing, TransitionParams, TransitionType } from '../model/types'
import { evalBezier } from '../animation/bezier'
import type { TransitionStyle } from '../composition/resolve'

export const TRANSITION_EASINGS: { id: TransitionEasing; label: string; bezier: [number, number, number, number] | null }[] = [
  { id: 'linear', label: 'Linear', bezier: null },
  { id: 'ease-in', label: 'Ease in', bezier: [0.32, 0, 0.67, 0] },
  { id: 'ease-out', label: 'Ease out', bezier: [0.33, 1, 0.68, 1] },
  { id: 'ease-in-out', label: 'Ease in & out', bezier: [0.65, 0, 0.35, 1] },
  { id: 'snap', label: 'Snap', bezier: [0.9, 0, 0.1, 1] }
]

/** Progress (0..1) through the easing curve; ends stay exact. */
export function easeTransition(p: number, easing: TransitionEasing | undefined): number {
  const x = Math.max(0, Math.min(1, p))
  const e = TRANSITION_EASINGS.find((t) => t.id === easing)
  if (!e?.bezier || x === 0 || x === 1) return x
  return Math.max(0, Math.min(1, evalBezier(e.bezier, x)))
}

/** Which options a transition style has. */
export function transitionParamSpec(type: TransitionType): { color?: string; strength?: boolean } {
  switch (type) {
    case 'fade-black':
      return { color: '#000000' }
    case 'fade-white':
    case 'flash':
      return { color: '#ffffff' }
    case 'blur':
    case 'zoom':
      return { strength: true }
    default:
      return {}
  }
}

const isHex = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)

/** Valid options only (bad colours / numbers dropped, strength clamped to 0..2). */
export function cleanTransitionParams(p: TransitionParams | undefined): TransitionParams | undefined {
  if (!p) return undefined
  const out: TransitionParams = {}
  if (isHex(p.color)) out.color = p.color
  if (typeof p.strength === 'number' && Number.isFinite(p.strength)) out.strength = Math.max(0, Math.min(2, p.strength))
  return Object.keys(out).length ? out : undefined
}

/** Apply a transition's options to its computed style. */
export function applyTransitionParams(style: TransitionStyle, type: TransitionType, params: TransitionParams | undefined): TransitionStyle {
  const p = cleanTransitionParams(params)
  if (!p) return style
  const spec = transitionParamSpec(type)
  let out = style
  if (spec.color && p.color && out.tintColor) out = { ...out, tintColor: p.color }
  if (spec.strength && p.strength !== undefined) {
    const k = p.strength
    out = { ...out, blur: out.blur * k, scaleMul: 1 + (out.scaleMul - 1) * k }
  }
  return out
}

/** Progress after easing, ready for `transitionStyle`. */
export function transitionProgress(tr: Pick<Transition, 'easing'>, linear: number): number {
  return easeTransition(linear, tr.easing)
}
