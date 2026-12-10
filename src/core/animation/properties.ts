/**
 * Catalog of keyframable clip properties: labels, groups and display units for
 * the keyframe UI. The resolver does not need this (it evaluates any path in
 * `clip.keyframes`); it exists so every panel names and formats a property the
 * same way. Effect parameters (`visual.effects.<id>.<param>`) are described by
 * `describeProperty` generically.
 */
import type { Clip } from '../model/types'
import { MAX_CLIP_GAIN } from '../audio/limiter'
import { HSL_HUES, WHEELS } from '../effects/colorGrade'

export interface AnimatablePropertyDef {
  path: string
  label: string
  group: 'Transform' | 'Opacity' | 'Crop' | 'Mask' | 'Adjust' | 'Color' | 'Audio' | 'Effects' | 'Text'
  /** Colour property: values are packed 0xRRGGBB (see COLOR_KEYFRAME_PATHS). */
  color?: boolean
  /** Displayed value = value × displayScale. */
  displayScale: number
  suffix: string
  precision: number
  min?: number
  max?: number
}

const pct = { displayScale: 100, suffix: '%', precision: 0 }

/** Color adjustment keys in panel order, with labels and ranges. */
export const ADJUSTMENTS: { key: string; label: string; min: number; max: number }[] = [
  { key: 'exposure', label: 'Exposure', min: -1, max: 1 },
  { key: 'brightness', label: 'Brightness', min: -1, max: 1 },
  { key: 'contrast', label: 'Contrast', min: -1, max: 1 },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1 },
  { key: 'vibrance', label: 'Vibrance', min: -1, max: 1 },
  { key: 'temperature', label: 'Temperature', min: -1, max: 1 },
  { key: 'tint', label: 'Tint', min: -1, max: 1 },
  { key: 'highlights', label: 'Highlights', min: -1, max: 1 },
  { key: 'shadows', label: 'Shadows', min: -1, max: 1 },
  { key: 'whites', label: 'Whites', min: -1, max: 1 },
  { key: 'blacks', label: 'Blacks', min: -1, max: 1 },
  { key: 'brilliance', label: 'Brilliance', min: -1, max: 1 },
  { key: 'clarity', label: 'Clarity', min: -1, max: 1 },
  { key: 'blur', label: 'Blur', min: 0, max: 1 },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 1 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 1 },
  { key: 'fade', label: 'Fade', min: 0, max: 1 },
  { key: 'grain', label: 'Grain', min: 0, max: 1 }
]

export const ANIMATABLE_PROPERTIES: AnimatablePropertyDef[] = [
  { path: 'visual.transform.x', label: 'Position X', group: 'Transform', ...pct, precision: 1 },
  { path: 'visual.transform.y', label: 'Position Y', group: 'Transform', ...pct, precision: 1 },
  { path: 'visual.transform.scaleX', label: 'Scale W', group: 'Transform', ...pct, min: 0.01 },
  { path: 'visual.transform.scaleY', label: 'Scale H', group: 'Transform', ...pct, min: 0.01 },
  { path: 'visual.transform.rotation', label: 'Rotation', group: 'Transform', displayScale: 1, suffix: '°', precision: 1 },
  { path: 'visual.opacity', label: 'Opacity', group: 'Opacity', ...pct, min: 0, max: 1 },
  ...(['left', 'top', 'right', 'bottom'] as const).map((s) => ({
    path: `visual.crop.${s}`,
    label: `Crop ${s}`,
    group: 'Crop' as const,
    ...pct,
    precision: 1,
    min: 0,
    max: 0.98
  })),
  { path: 'visual.mask.centerX', label: 'Mask X', group: 'Mask', ...pct, precision: 1 },
  { path: 'visual.mask.centerY', label: 'Mask Y', group: 'Mask', ...pct, precision: 1 },
  { path: 'visual.mask.width', label: 'Mask W', group: 'Mask', ...pct, min: 0 },
  { path: 'visual.mask.height', label: 'Mask H', group: 'Mask', ...pct, min: 0 },
  { path: 'visual.mask.rotation', label: 'Mask rotation', group: 'Mask', displayScale: 1, suffix: '°', precision: 1 },
  { path: 'visual.mask.feather', label: 'Mask feather', group: 'Mask', ...pct, min: 0, max: 1 },
  { path: 'visual.mask.expansion', label: 'Mask expand', group: 'Mask', ...pct, precision: 1, min: -0.5, max: 0.5 },
  { path: 'visual.mask.roundness', label: 'Mask round', group: 'Mask', ...pct, min: 0, max: 1 },
  { path: 'visual.mask.innerRadius', label: 'Star inner', group: 'Mask', ...pct, min: 0.05, max: 1 },
  { path: 'visual.chromaKey.similarity', label: 'Key strength', group: 'Mask', ...pct, min: 0, max: 1 },
  { path: 'visual.chromaKey.smoothness', label: 'Key edges', group: 'Mask', ...pct, min: 0, max: 1 },
  { path: 'visual.chromaKey.spill', label: 'Key spill', group: 'Mask', ...pct, min: 0, max: 1 },
  ...ADJUSTMENTS.map((a) => ({ path: `visual.adjustments.${a.key}`, label: a.label, group: 'Adjust' as const, ...pct, min: a.min, max: a.max })),
  ...HSL_HUES.flatMap((h) =>
    (['hue', 'saturation', 'lightness'] as const).map((f) => ({
      path: `visual.color.hsl.${h.key}.${f}`,
      label: `HSL ${h.label} ${f}`,
      group: 'Color' as const,
      ...pct,
      min: -1,
      max: 1
    }))
  ),
  ...WHEELS.flatMap((w) =>
    (['x', 'y', 'luma'] as const).map((f) => ({
      path: `visual.color.wheels.${w}.${f}`,
      label: `${w[0].toUpperCase()}${w.slice(1)} ${f === 'luma' ? 'brightness' : `wheel ${f}`}`,
      group: 'Color' as const,
      ...pct,
      min: -1,
      max: 1
    }))
  ),
  { path: 'audio.volume', label: 'Volume', group: 'Audio', ...pct, min: 0, max: MAX_CLIP_GAIN },
  { path: 'audio.pan', label: 'Pan', group: 'Audio', ...pct, min: -1, max: 1 },
  { path: 'text.fontSize', label: 'Font size', group: 'Text', displayScale: 1080, suffix: '', precision: 0, min: 0.002, max: 2 },
  { path: 'text.letterSpacing', label: 'Letter spacing', group: 'Text', ...pct, min: -0.5, max: 2 },
  { path: 'text.lineHeight', label: 'Line spacing', group: 'Text', displayScale: 1, suffix: '', precision: 2, min: 0.5, max: 4 },
  { path: 'text.stroke.width', label: 'Outline width', group: 'Text', ...pct, min: 0, max: 1 },
  { path: 'text.background.opacity', label: 'Box opacity', group: 'Text', ...pct, min: 0, max: 1 },
  { path: 'text.color', label: 'Text colour', group: 'Text', displayScale: 1, suffix: '', precision: 0, color: true },
  { path: 'text.stroke.color', label: 'Outline colour', group: 'Text', displayScale: 1, suffix: '', precision: 0, color: true },
  { path: 'audio.fx.filter.cutoff', label: 'Filter cutoff', group: 'Audio', displayScale: 1, suffix: ' Hz', precision: 0, min: 20, max: 20000 },
  { path: 'audio.fx.mix', label: 'Effect mix', group: 'Audio', ...pct, min: 0, max: 1 }
]

/** Keyframable paths of optional fields (present only once the feature is used on the clip). */
const OPTIONAL_PROPERTIES: AnimatablePropertyDef[] = [
  { path: 'visual.transform.straighten', label: 'Straighten', group: 'Transform', displayScale: 1, suffix: '°', precision: 1, min: -45, max: 45 },
  { path: 'visual.lumaKey.threshold', label: 'Luma key threshold', group: 'Mask', ...pct, min: 0, max: 1 },
  { path: 'visual.lumaKey.softness', label: 'Luma key softness', group: 'Mask', ...pct, min: 0, max: 1 },
  { path: 'visual.filter.intensity', label: 'Filter intensity', group: 'Effects', ...pct, min: 0, max: 1 }
]

const BY_PATH = new Map([...ANIMATABLE_PROPERTIES, ...OPTIONAL_PROPERTIES].map((d) => [d.path, d]))

/** Definition for any keyframable path, including effect parameters. */
export function describeProperty(path: string, clip?: Clip): AnimatablePropertyDef {
  const known = BY_PATH.get(path)
  if (known) return known
  const m = /^visual\.effects\.([^.]+)\.(.+)$/.exec(path)
  if (m) {
    const effect = clip && 'visual' in clip ? clip.visual.effects.find((e) => e.id === m[1]) : undefined
    const name = effect ? effect.type.replace(/-/g, ' ') : 'Effect'
    return { path, label: `${name[0].toUpperCase()}${name.slice(1)} ${m[2]}`, group: 'Effects', displayScale: 1, suffix: '', precision: 2 }
  }
  const pm = /^visual\.mask\.points\.(\d+)\.(\w+)$/.exec(path)
  if (pm) return { path, label: `Mask path ${Number(pm[1]) + 1} ${pm[2]}`, group: 'Mask', ...pct, precision: 1 }
  const xm = /^visual\.masks\.([^.]+)\.(\w+)$/.exec(path)
  if (xm) {
    const i = clip && 'visual' in clip ? (clip.visual.masks ?? []).findIndex((m) => m.id === xm[1]) : -1
    const base = BY_PATH.get(`visual.mask.${xm[2]}`)
    const n = i >= 0 ? i + 2 : 2
    if (base) return { ...base, path, label: base.label.replace(/^Mask/, `Mask ${n}`).replace(/^Star/, `Mask ${n} star`) }
    return { path, label: `Mask ${n} ${xm[2]}`, group: 'Mask', ...pct, precision: 1 }
  }
  const last = path.split('.').pop() ?? path
  return { path, label: last, group: 'Effects', displayScale: 1, suffix: '', precision: 2 }
}
