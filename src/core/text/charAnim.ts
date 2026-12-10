/**
 * Per-character and per-word text In / Out animations (original set).
 *
 * The resolver works out which preset is running and how far along it is
 * (`TextCharAnim`); the canvas text drawer lays the glyphs out and asks
 * `glyphLook` how to draw each one. Both are shared by the preview and the
 * exporter, so a frame at time t is identical in both. Everything here is pure.
 */
import type { AnimationPreset } from '../model/types'

export type CharPreset = Extract<
  AnimationPreset,
  'chars-fade' | 'chars-rise' | 'chars-pop' | 'chars-blur' | 'chars-wave' | 'chars-drop' | 'chars-spin' | 'typewriter-cursor' | 'scramble' | 'words-slide'
>

export const CHAR_PRESETS: { id: CharPreset; inLabel: string; outLabel: string }[] = [
  { id: 'chars-fade', inLabel: 'Letters fade in', outLabel: 'Letters fade out' },
  { id: 'chars-rise', inLabel: 'Letters rise', outLabel: 'Letters float away' },
  { id: 'chars-pop', inLabel: 'Letters pop', outLabel: 'Letters shrink' },
  { id: 'chars-blur', inLabel: 'Letters unblur', outLabel: 'Letters blur out' },
  { id: 'chars-wave', inLabel: 'Wave in', outLabel: 'Wave out' },
  { id: 'chars-drop', inLabel: 'Letters drop in', outLabel: 'Letters fall' },
  { id: 'chars-spin', inLabel: 'Letters spin in', outLabel: 'Letters spin out' },
  { id: 'typewriter-cursor', inLabel: 'Typing with cursor', outLabel: 'Delete with cursor' },
  { id: 'scramble', inLabel: 'Scramble', outLabel: 'Scramble out' },
  { id: 'words-slide', inLabel: 'Words slide in', outLabel: 'Words slide out' }
]

const IDS = new Set<string>(CHAR_PRESETS.map((p) => p.id))

export function isCharPreset(p: AnimationPreset | undefined | null): p is CharPreset {
  return !!p && IDS.has(p)
}

/** Running per-glyph animation of a text layer at one instant. */
export interface TextCharAnim {
  preset: CharPreset
  /** 0..1 progress through the animation (linear in time; each glyph eases its own part). */
  progress: number
  /** true: In animation (glyphs arrive); false: Out (glyphs leave). */
  entering: boolean
}

/** How one glyph is drawn. Offsets and blur are in font-size units (em). */
export interface GlyphLook {
  visible: boolean
  alpha: number
  dx: number
  dy: number
  scale: number
  /** Radians, clockwise. */
  rotation: number
  /** Blur radius, em. */
  blur: number
  /** Draw this character instead of the real one (scramble). */
  char?: string
}

const REST: GlyphLook = { visible: true, alpha: 1, dx: 0, dy: 0, scale: 1, rotation: 0, blur: 0 }

/** Part of the timeline each glyph animates over (the rest is the stagger). */
const WINDOW = 0.4

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3)
function easeOutBack(x: number): number {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}

/** This glyph's own 0..1 progress, staggered by its index among `count`. */
export function staggered(progress: number, index: number, count: number, window = WINDOW): number {
  if (count <= 1) return clamp01(progress)
  const start = (index / (count - 1)) * (1 - window)
  return clamp01((progress - start) / window)
}

const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+?'

/** Deterministic pseudo-random character for glyph `i` at step `step` (same in preview and export). */
export function scrambleChar(i: number, step: number): string {
  let h = (i * 374761393 + step * 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return SCRAMBLE_CHARS[Math.abs(h) % SCRAMBLE_CHARS.length]
}

/**
 * Look of glyph `index` (of `count` visible glyphs; `word`/`wordCount` index its
 * word for per-word presets) for the animation state `a`.
 */
export function glyphLook(a: TextCharAnim, index: number, count: number, word = 0, wordCount = 1): GlyphLook {
  const p = clamp01(a.progress)
  // Per-word presets stagger by word; typewriter / scramble go strictly in order; others overlap.
  const q =
    a.preset === 'words-slide'
      ? staggered(p, word, wordCount, 0.5)
      : a.preset === 'typewriter-cursor'
        ? staggered(p, index, count, count > 1 ? 1 / count : 1)
        : staggered(p, index, count)
  // `present`: 1 = at rest, 0 = fully away. Out animations run the same motion backwards, glyphs leaving in reading order.
  const present = a.entering ? q : 1 - q
  if (present >= 1) return REST
  const away = 1 - present
  switch (a.preset) {
    case 'chars-fade':
      return { ...REST, alpha: present }
    case 'chars-rise':
      return { ...REST, alpha: present, dy: (a.entering ? 0.6 : -0.6) * (1 - easeOutCubic(present)) }
    case 'chars-pop':
      return { ...REST, alpha: Math.min(1, present * 2), scale: a.entering ? Math.max(0, easeOutBack(present)) : present }
    case 'chars-blur':
      return { ...REST, alpha: present, blur: 0.35 * away, scale: 1 + 0.25 * away }
    case 'chars-wave':
      // Letters arc up and settle, one after another.
      return { ...REST, alpha: Math.min(1, present * 3), dy: -0.55 * Math.sin(Math.PI * present) + 0.3 * away }
    case 'chars-drop':
      return { ...REST, alpha: Math.min(1, present * 2), dy: (a.entering ? -1.2 : 1.2) * (1 - easeOutCubic(present)) }
    case 'chars-spin':
      return { ...REST, alpha: present, rotation: (a.entering ? -1 : 1) * Math.PI * away, scale: 0.4 + 0.6 * present }
    case 'typewriter-cursor':
      return present > 0.5 ? REST : { ...REST, visible: false }
    case 'scramble':
      if (present <= 0) return { ...REST, visible: false }
      return { ...REST, alpha: Math.min(1, 0.4 + present), char: scrambleChar(index, Math.floor(p * 24)) }
    case 'words-slide':
      return { ...REST, alpha: present, dx: (a.entering ? 0.8 : -0.8) * (1 - easeOutCubic(present)) }
    default:
      return REST
  }
}

/**
 * Typewriter with cursor: the cursor sits after the last shown glyph while
 * the animation runs (index = number of glyphs shown). Blinks twice a second
 * of animation progress so frames are reproducible.
 */
export function cursorState(a: TextCharAnim, count: number, seconds: number): { after: number; visible: boolean } | null {
  if (a.preset !== 'typewriter-cursor') return null
  let shown = 0
  for (let i = 0; i < count; i++) if (glyphLook(a, i, count).visible) shown++
  const moving = a.progress > 0 && a.progress < 1
  const visible = moving || Math.floor(seconds * 2) % 2 === 0
  return { after: shown, visible }
}
