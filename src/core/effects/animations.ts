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
