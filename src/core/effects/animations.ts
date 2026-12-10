/**
 * Continuous motion evaluated by the resolver (so preview and export agree):
 *  - loop animation presets for `visual.animationLoop` (sticker-style motion),
 *  - transform effects from the effect catalog (camera shake, zoom pulse).
 */
import type { AnimationPreset, Effect } from '../model/types'
import { paramValue } from './catalog'

export interface Motion {
  /** Offset as fraction of the canvas. */
  dx: number
  dy: number
  scale: number
  /** Degrees. */
  rotation: number
  opacity: number
}

export const NO_MOTION: Motion = { dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1 }

export const LOOP_PRESETS: { preset: AnimationPreset; name: string }[] = [
  { preset: 'none', name: 'None' },
  { preset: 'ken-burns', name: 'Ken Burns' },
  { preset: 'pulse', name: 'Pulse' },
  { preset: 'bounce', name: 'Bounce' },
  { preset: 'spin', name: 'Spin' },
  { preset: 'wiggle', name: 'Wiggle' },
  { preset: 'float', name: 'Float' },
  { preset: 'swing', name: 'Swing' },
  { preset: 'heartbeat', name: 'Heartbeat' },
  { preset: 'flicker', name: 'Flicker' }
]

const TAU = Math.PI * 2
const fract = (v: number) => v - Math.floor(v)

/**
 * Loop motion at clip-local time `tSec` for a cycle of `periodSec`.
 * (Ken Burns depends on the whole clip and stays in resolve.ts.)
 */
export function loopMotion(preset: AnimationPreset, tSec: number, periodSec: number): Motion {
  const T = periodSec > 0.05 ? periodSec : 1
  const ph = tSec / T
  switch (preset) {
    case 'pulse':
      return { ...NO_MOTION, scale: 1 + 0.08 * Math.sin(TAU * ph) }
    case 'bounce': {
      const s = Math.abs(Math.sin(Math.PI * ph))
      return { ...NO_MOTION, dy: -0.04 * s, scale: 1 + 0.03 * (1 - s) }
    }
    case 'spin':
      return { ...NO_MOTION, rotation: 360 * fract(ph) }
    case 'wiggle':
      return { ...NO_MOTION, rotation: 8 * Math.sin(TAU * ph * 2) }
    case 'float':
      return { ...NO_MOTION, dy: 0.015 * Math.sin(TAU * ph), dx: 0.008 * Math.sin(Math.PI * ph) }
    case 'swing':
      return { ...NO_MOTION, rotation: 12 * Math.sin(TAU * ph) }
    case 'heartbeat': {
      const f = fract(ph)
      const beat = Math.exp(-Math.pow(f * 20, 2)) + 0.6 * Math.exp(-Math.pow((f - 0.22) * 20, 2)) + Math.exp(-Math.pow((f - 1) * 20, 2))
      return { ...NO_MOTION, scale: 1 + 0.12 * beat }
    }
    case 'flicker': {
      const step = Math.floor(tSec * 12)
      const r = fract(Math.sin(step * 12.9898) * 43758.5453)
      return { ...NO_MOTION, opacity: r > 0.8 ? 0.45 : 1 }
    }
    default:
      return NO_MOTION
  }
}

/** Combined motion of transform effects (shake, zoom pulse) at `tSec`. */
export function effectMotion(effects: Effect[], tSec: number): Motion {
  let m: Motion | null = null
  for (const e of effects) {
    if (!e.enabled) continue
    if (e.type === 'shake') {
      const A = paramValue('shake', e.params, 'amplitude')
      const f = paramValue('shake', e.params, 'frequency')
      const w = TAU * f * tSec
      m ??= { ...NO_MOTION }
      m.dx += A * (0.6 * Math.sin(w) + 0.4 * Math.sin(w * 1.7 + 1.3))
      m.dy += A * (0.6 * Math.sin(w * 1.3 + 0.5) + 0.4 * Math.sin(w * 2.1 + 2.1))
      m.rotation += A * 40 * Math.sin(w * 0.9 + 0.7)
      // Slight overscan so shaken edges don't reveal the background.
      m.scale *= 1 + A * 2.5
    } else if (e.type === 'zoom-pulse') {
      const a = paramValue('zoom-pulse', e.params, 'amount')
      const f = paramValue('zoom-pulse', e.params, 'frequency')
      m ??= { ...NO_MOTION }
      m.scale *= 1 + a * Math.pow(1 - fract(tSec * f), 3)
    }
  }
  return m ?? NO_MOTION
}

// ---------------------------------------------------------------------------
// In / Out presets and whole-clip combos (VE-040, TR-018, TR-019, TR-020)
// ---------------------------------------------------------------------------

/** Motion of an animation state; `blur` is in Adjust > Blur units (1 = 2% of canvas height). */
export interface AnimMotion extends Motion {
  blur: number
}

const REST: AnimMotion = { ...NO_MOTION, blur: 0 }

/** In/Out presets offered for photos, videos and shapes, in menu order. */
export const IN_OUT_PRESETS: { id: AnimationPreset; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'slide-left', label: 'Slide left' },
  { id: 'slide-right', label: 'Slide right' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'slide-down', label: 'Slide down' },
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'zoom-out', label: 'Zoom out' },
  { id: 'pop', label: 'Pop' },
  { id: 'rise', label: 'Rise' },
  { id: 'drop', label: 'Drop' },
  { id: 'turn', label: 'Turn' },
  { id: 'spin-zoom', label: 'Spin zoom' },
  { id: 'sway', label: 'Sway' },
  { id: 'hop', label: 'Bounce' },
  { id: 'blur', label: 'Blur' },
  { id: 'shake', label: 'Shake' }
]

/** Combos: one motion over the whole clip (they replace In / Out). */
export const COMBO_PRESETS: { id: AnimationPreset; label: string }[] = [
  { id: 'combo-zoom-wave', label: 'Zoom in and out' },
  { id: 'combo-sway', label: 'Sway left and right' },
  { id: 'combo-tumble', label: 'Tumble in, tumble out' },
  { id: 'combo-shake', label: 'Handheld shake' },
  { id: 'combo-drift', label: 'Drift and settle' },
  { id: 'combo-pop', label: 'Pop in, shrink out' }
]

export function isComboPreset(p: AnimationPreset | undefined | null): boolean {
  return !!p && p.startsWith('combo-')
}

/**
 * The In/Out presets added with TR-018: `k` is how far from rest the layer is
 * (1 = fully away, 0 = at rest, already eased), `entering` picks the direction.
 * Every preset is exactly at rest at k = 0, and invisible or offset at k = 1.
 * Returns null for presets this function does not own.
 */
export function inOutMotion(preset: AnimationPreset, k: number, entering: boolean): AnimMotion | null {
  const q = 1 - k
  const dir = entering ? 1 : -1
  switch (preset) {
    case 'turn':
      return { ...REST, opacity: q, rotation: -dir * 90 * k, scale: 1 - 0.3 * k }
    case 'spin-zoom':
      return { ...REST, opacity: Math.min(1, q * 1.5), rotation: -dir * 360 * k, scale: 1 - 0.8 * k }
    case 'sway':
      // Damped swing that settles at rest.
      return { ...REST, opacity: Math.min(1, q * 3), rotation: 28 * k * Math.cos(3 * Math.PI * q) }
    case 'hop':
      // Falls in from above and bounces (out: hops up and away).
      return { ...REST, opacity: Math.min(1, q * 4), dy: -0.3 * k * Math.abs(Math.cos(1.5 * Math.PI * q)) }
    case 'blur':
      return { ...REST, opacity: q, blur: 4 * k, scale: 1 + 0.06 * k }
    case 'shake':
      return { ...REST, opacity: Math.min(1, q * 3), dx: 0.05 * k * Math.sin(q * Math.PI * 9), rotation: 6 * k * Math.sin(q * Math.PI * 7) }
    case 'drop':
      return { ...REST, opacity: q, dy: dir * -0.12 * k }
    default:
      return null
  }
}

const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** Combo motion at clip progress `u` (0..1) and clip-local time `tSec`. */
export function comboMotion(preset: AnimationPreset, u: number, tSec: number): AnimMotion {
  const x = Math.min(1, Math.max(0, u))
  switch (preset) {
    case 'combo-zoom-wave':
      return { ...REST, scale: 1 + 0.2 * Math.sin(Math.PI * x) }
    case 'combo-sway':
      return { ...REST, rotation: 8 * Math.sin(TAU * 2 * x) * Math.sin(Math.PI * x) }
    case 'combo-tumble': {
      const a = 1 - smooth(x / 0.25) // arriving
      const b = smooth((x - 0.75) / 0.25) // leaving
      return { ...REST, rotation: -60 * a + 60 * b, dy: -0.15 * a + 0.15 * b, scale: 1 - 0.3 * (a + b), opacity: 1 - Math.max(a, b) }
    }
    case 'combo-shake': {
      const w = TAU * 3 * tSec
      return { ...REST, dx: 0.006 * (Math.sin(w) + 0.5 * Math.sin(w * 2.3 + 1)), dy: 0.006 * (Math.sin(w * 1.4 + 0.4) + 0.5 * Math.sin(w * 2.9 + 2)), rotation: 0.8 * Math.sin(w * 0.8), scale: 1.04 }
    }
    case 'combo-drift':
      return { ...REST, scale: 1.18 - 0.18 * smooth(x), dx: -0.03 * (1 - smooth(x)) }
    case 'combo-pop': {
      const a = 1 - smooth(x / 0.15)
      const b = smooth((x - 0.85) / 0.15)
      return { ...REST, scale: 1 - 0.6 * a - 0.9 * b + 0.12 * Math.sin(Math.PI * Math.min(1, x / 0.2)) * (x < 0.2 ? 1 : 0), opacity: 1 - Math.max(a, b) }
    }
    default:
      return REST
  }
}
