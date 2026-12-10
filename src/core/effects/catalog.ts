/**
 * Catalog of built-in video effects: display names, categories and parameter
 * definitions. Pure data; the pixel math lives in `kernels.ts` (reference
 * implementation, used by the CPU renderer and unit tests) and in the GLSL next
 * to it in `kernels.ts` / `blur.ts` (GPU), which mirror each other.
 *
 * Every parameter is a number so it can be keyframed as
 * `visual.effects.<effectId>.<key>`.
 *
 * Spatial parameters are fractions of the layer (or canvas) size, never pixels,
 * so preview (screen resolution) and export (full resolution) look the same.
 */
import type { Effect, EffectType } from '../model/types'
import { createId } from '../model/ids'

export type EffectCategory = 'color' | 'retro' | 'light' | 'distort' | 'blur' | 'stylize' | 'motion' | 'body' | 'frame' | 'particles'

export interface EffectParamDef {
  key: string
  label: string
  min: number
  max: number
  default: number
  step?: number
  /** Shown as an angle/hue picker (degrees). */
  unit?: 'deg' | 'hz' | 'x'
}

export interface EffectDef {
  type: EffectType
  name: string
  category: EffectCategory
  description: string
  params: EffectParamDef[]
  /** Changes over time on its own (uses the clip-local time). */
  animated?: boolean
  /** Moves the layer (applied by the resolver as a transform, not a pixel pass). */
  transform?: boolean
}

const amount = (d = 1): EffectParamDef => ({ key: 'amount', label: 'Amount', min: 0, max: 1, default: d, step: 0.01 })

export const EFFECTS: EffectDef[] = [
  // ---- color
  { type: 'grayscale', name: 'Black & White', category: 'color', description: 'Removes color.', params: [amount()] },
  { type: 'sepia', name: 'Sepia', category: 'color', description: 'Warm brown antique tone.', params: [amount()] },
  { type: 'invert', name: 'Invert', category: 'color', description: 'Photo negative.', params: [amount()] },
  {
    type: 'posterize',
    name: 'Posterize',
    category: 'color',
    description: 'Reduces the number of color levels.',
    params: [{ key: 'levels', label: 'Levels', min: 2, max: 16, default: 5, step: 1 }]
  },
  {
    type: 'threshold',
    name: 'Comic B&W',
    category: 'stylize',
    description: 'Hard black-and-white ink look.',
    params: [
      { key: 'level', label: 'Level', min: 0, max: 1, default: 0.5, step: 0.01 },
      { key: 'softness', label: 'Softness', min: 0, max: 0.5, default: 0.04, step: 0.01 }
    ]
  },
  {
    type: 'duotone',
    name: 'Duotone',
    category: 'color',
    description: 'Maps shadows and highlights to two colors.',
    params: [
      { key: 'shadowHue', label: 'Shadow hue', min: 0, max: 360, default: 250, step: 1, unit: 'deg' },
      { key: 'highlightHue', label: 'Highlight hue', min: 0, max: 360, default: 35, step: 1, unit: 'deg' },
      amount()
    ]
  },
  {
    type: 'solarize',
    name: 'Solarize',
    category: 'color',
    description: 'Inverts tones above a threshold.',
    params: [{ key: 'threshold', label: 'Threshold', min: 0, max: 1, default: 0.5, step: 0.01 }]
  },
  {
    type: 'hue-cycle',
    name: 'Rainbow Cycle',
    category: 'color',
    description: 'Rotates hues over time.',
    animated: true,
    params: [
      { key: 'speed', label: 'Speed', min: 0, max: 2, default: 0.25, step: 0.01, unit: 'hz' },
      { key: 'offset', label: 'Hue shift', min: 0, max: 360, default: 0, step: 1, unit: 'deg' }
    ]
  },
  // ---- retro
  {
    type: 'film-grain',
    name: 'Film Grain',
    category: 'retro',
    description: 'Animated photographic grain.',
    animated: true,
    params: [amount(0.3), { key: 'size', label: 'Grain size', min: 1, max: 4, default: 1.5, step: 0.1 }]
  },
  {
    type: 'scanlines',
    name: 'Scanlines',
    category: 'retro',
    description: 'CRT monitor lines.',
    params: [
      { key: 'lines', label: 'Lines', min: 40, max: 800, default: 240, step: 1 },
      { key: 'intensity', label: 'Intensity', min: 0, max: 1, default: 0.35, step: 0.01 }
    ]
  },
  { type: 'vhs', name: 'VHS', category: 'retro', description: 'Tape wobble, color bleed and noise.', animated: true, params: [amount(0.7)] },
  { type: 'old-film', name: 'Old Film', category: 'retro', description: 'Sepia, flicker, dust and scratches.', animated: true, params: [amount(0.8)] },
  { type: 'tv-static', name: 'TV Static', category: 'retro', description: 'Analog snow noise.', animated: true, params: [amount(0.5)] },
  {
    type: 'halftone',
    name: 'Halftone',
    category: 'stylize',
    description: 'Printed comic dot pattern.',
    params: [{ key: 'size', label: 'Dot size', min: 0.004, max: 0.05, default: 0.012, step: 0.001 }]
  },
  // ---- light
  {
    type: 'vignette',
    name: 'Vignette',
    category: 'light',
    description: 'Darkens the edges.',
    params: [amount(0.6), { key: 'softness', label: 'Softness', min: 0.05, max: 1, default: 0.5, step: 0.01 }]
  },
  {
    type: 'light-leak',
    name: 'Light Leak',
    category: 'light',
    description: 'Drifting warm film light leak.',
    animated: true,
    params: [
      { key: 'intensity', label: 'Intensity', min: 0, max: 1, default: 0.6, step: 0.01 },
      { key: 'speed', label: 'Speed', min: 0, max: 2, default: 0.3, step: 0.01, unit: 'hz' },
      { key: 'hue', label: 'Hue', min: 0, max: 360, default: 25, step: 1, unit: 'deg' }
    ]
  },
  {
    type: 'strobe',
    name: 'Strobe Flash',
    category: 'light',
    description: 'Rhythmic white flashes.',
    animated: true,
    params: [
      { key: 'frequency', label: 'Frequency', min: 0.5, max: 12, default: 4, step: 0.1, unit: 'hz' },
      { key: 'intensity', label: 'Intensity', min: 0, max: 1, default: 0.6, step: 0.01 }
    ]
  },
  {
    type: 'glow',
    name: 'Glow',
    category: 'light',
    description: 'Soft bloom around bright areas.',
    params: [
      { key: 'threshold', label: 'Threshold', min: 0, max: 1, default: 0.6, step: 0.01 },
      { key: 'strength', label: 'Strength', min: 0, max: 2, default: 0.8, step: 0.01 },
      { key: 'radius', label: 'Radius', min: 0.002, max: 0.15, default: 0.03, step: 0.001 }
    ]
  },
  // ---- distort
  {
    type: 'pixelate',
    name: 'Pixelate',
    category: 'distort',
    description: 'Mosaic blocks.',
    params: [{ key: 'size', label: 'Block size', min: 0.002, max: 0.1, default: 0.02, step: 0.001 }]
  },
  {
    type: 'mirror',
    name: 'Mirror',
    category: 'distort',
    description: 'Reflects one half (or quarter) of the picture.',
    params: [{ key: 'mode', label: 'Mode (0 L→R, 1 R→L, 2 T→B, 3 quad)', min: 0, max: 3, default: 0, step: 1 }]
  },
  {
    type: 'kaleidoscope',
    name: 'Kaleidoscope',
    category: 'distort',
    description: 'Rotating mirrored segments.',
    animated: true,
    params: [
      { key: 'segments', label: 'Segments', min: 2, max: 16, default: 6, step: 1 },
      { key: 'rotation', label: 'Spin (deg/s)', min: -180, max: 180, default: 20, step: 1 }
    ]
  },
  {
    type: 'swirl',
    name: 'Swirl',
    category: 'distort',
    description: 'Twists the center.',
    params: [
      { key: 'strength', label: 'Strength', min: -10, max: 10, default: 3, step: 0.1 },
      { key: 'radius', label: 'Radius', min: 0.05, max: 1, default: 0.5, step: 0.01 }
    ]
  },
  {
    type: 'bulge',
    name: 'Fisheye',
    category: 'distort',
    description: 'Bulges (or pinches) the center.',
    params: [
      { key: 'strength', label: 'Strength', min: -1, max: 1, default: 0.5, step: 0.01 },
      { key: 'radius', label: 'Radius', min: 0.05, max: 1, default: 0.5, step: 0.01 }
    ]
  },
  {
    type: 'wave',
    name: 'Wave',
    category: 'distort',
    description: 'Wavy water ripple.',
    animated: true,
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 0.1, default: 0.02, step: 0.001 },
      { key: 'frequency', label: 'Frequency', min: 1, max: 30, default: 6, step: 0.5 },
      { key: 'speed', label: 'Speed', min: 0, max: 5, default: 1, step: 0.1, unit: 'hz' }
    ]
  },
  {
    type: 'rgb-split',
    name: 'RGB Split',
    category: 'distort',
    description: 'Chromatic aberration.',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 0.05, default: 0.01, step: 0.001 },
      { key: 'angle', label: 'Angle', min: 0, max: 360, default: 0, step: 1, unit: 'deg' }
    ]
  },
  {
    type: 'glitch',
    name: 'Glitch',
    category: 'distort',
    description: 'Digital block glitches and color tearing.',
    animated: true,
    params: [amount(0.6), { key: 'speed', label: 'Speed', min: 1, max: 30, default: 10, step: 1, unit: 'hz' }]
  },
  // ---- blur
  {
    type: 'gaussian-blur',
    name: 'Blur',
    category: 'blur',
    description: 'Smooth Gaussian blur; edges stay filled.',
    params: [{ key: 'radius', label: 'Radius', min: 0, max: 0.06, default: 0.01, step: 0.001 }]
  },
  {
    type: 'zoom-blur',
    name: 'Zoom Blur',
    category: 'blur',
    description: 'Radial speed blur from the center.',
    params: [{ key: 'strength', label: 'Strength', min: 0, max: 0.5, default: 0.15, step: 0.01 }]
  },
  {
    type: 'motion-blur',
    name: 'Directional Blur',
    category: 'blur',
    description: 'Blur along one direction.',
    params: [
      { key: 'length', label: 'Length', min: 0, max: 0.1, default: 0.03, step: 0.001 },
      { key: 'angle', label: 'Angle', min: 0, max: 360, default: 0, step: 1, unit: 'deg' }
    ]
  },
  // ---- stylize
  {
    type: 'edge-detect',
    name: 'Sketch',
    category: 'stylize',
    description: 'Pencil sketch (mode 0) or neon outlines (mode 1).',
    params: [
      { key: 'strength', label: 'Strength', min: 0, max: 3, default: 1, step: 0.01 },
      { key: 'mode', label: 'Mode (0 sketch, 1 neon)', min: 0, max: 1, default: 0, step: 1 }
    ]
  },
  { type: 'emboss', name: 'Emboss', category: 'stylize', description: 'Raised metal relief.', params: [{ key: 'strength', label: 'Strength', min: 0, max: 3, default: 1, step: 0.01 }] },
  // ---- motion (transform effects, applied by the resolver)
  {
    type: 'shake',
    name: 'Camera Shake',
    category: 'motion',
    description: 'Handheld / impact shake.',
    animated: true,
    transform: true,
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 0.1, default: 0.015, step: 0.001 },
      { key: 'frequency', label: 'Frequency', min: 1, max: 30, default: 8, step: 0.5, unit: 'hz' }
    ]
  },
  {
    type: 'zoom-pulse',
    name: 'Zoom Pulse',
    category: 'motion',
    description: 'Beat-like zoom bumps.',
    animated: true,
    transform: true,
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 0.3, default: 0.08, step: 0.01 },
      { key: 'frequency', label: 'Frequency', min: 0.2, max: 5, default: 2, step: 0.1, unit: 'hz' }
    ]
  },
  // ---- body (draw around the transparent edge of a layer: player cutouts, stickers, text)
  {
    type: 'body-outline',
    name: 'Body Outline',
    category: 'body',
    description: 'Neon outline around a cut-out person (AI tab → Body effects), sticker or text.',
    params: [
      { key: 'hue', label: 'Color', min: 0, max: 360, default: 190, step: 1, unit: 'deg' },
      { key: 'width', label: 'Width', min: 0.001, max: 0.03, default: 0.006, step: 0.001 },
      { key: 'glow', label: 'Glow', min: 0, max: 1, default: 0.6, step: 0.01 }
    ]
  },
  {
    type: 'body-aura',
    name: 'Body Aura',
    category: 'body',
    description: 'Soft glowing aura around a cut-out person, sticker or text.',
    animated: true,
    params: [
      { key: 'hue', label: 'Color', min: 0, max: 360, default: 45, step: 1, unit: 'deg' },
      { key: 'size', label: 'Size', min: 0.005, max: 0.1, default: 0.035, step: 0.001 },
      { key: 'intensity', label: 'Intensity', min: 0, max: 3, default: 1.6, step: 0.01 },
      { key: 'pulse', label: 'Pulse', min: 0, max: 5, default: 1, step: 0.1, unit: 'hz' }
    ]
  },
  {
    type: 'silhouette',
    name: 'Silhouette',
    category: 'body',
    description: 'Fills a layer with one color, keeping its shape.',
    params: [
      { key: 'hue', label: 'Color', min: 0, max: 360, default: 200, step: 1, unit: 'deg' },
      { key: 'brightness', label: 'Brightness', min: 0, max: 1, default: 1, step: 0.01 },
      amount(1)
    ]
  }
]

// ---- Batch 2: frames, split screen, light and particles (procedural, deterministic per frame)
EFFECTS.push(
  {
    type: 'cinema-bars',
    name: 'Cinematic Bars',
    category: 'frame',
    description: 'Letterbox bars to a wide aspect ratio; can slide in at the start.',
    params: [
      { key: 'ratio', label: 'Aspect ratio', min: 1, max: 3, default: 2.35, step: 0.01, unit: 'x' },
      { key: 'amount', label: 'Amount', min: 0, max: 1, default: 1, step: 0.01 },
      { key: 'open', label: 'Slide in (s)', min: 0, max: 5, default: 0, step: 0.1 },
      { key: 'brightness', label: 'Bar brightness', min: 0, max: 1, default: 0, step: 0.01 }
    ]
  },
  {
    type: 'film-frame',
    name: 'Film Strip',
    category: 'frame',
    description: 'Film edges with sprocket holes.',
    params: [
      { key: 'width', label: 'Border width', min: 0.02, max: 0.2, default: 0.07, step: 0.005 },
      amount(1)
    ]
  },
  {
    type: 'round-frame',
    name: 'Rounded Frame',
    category: 'frame',
    description: 'The picture in a soft rounded window.',
    params: [
      { key: 'margin', label: 'Margin', min: 0, max: 0.3, default: 0.06, step: 0.005 },
      { key: 'radius', label: 'Corner radius', min: 0, max: 0.5, default: 0.08, step: 0.005 },
      { key: 'softness', label: 'Softness', min: 0, max: 0.2, default: 0.02, step: 0.005 },
      { key: 'brightness', label: 'Background', min: 0, max: 1, default: 0.05, step: 0.01 }
    ]
  },
  {
    type: 'split-screen',
    name: 'Split Screen',
    category: 'frame',
    description: 'Tiles the picture into rows × columns of copies.',
    params: [
      { key: 'rows', label: 'Rows', min: 1, max: 4, default: 2, step: 1 },
      { key: 'columns', label: 'Columns', min: 1, max: 4, default: 2, step: 1 },
      { key: 'gap', label: 'Gap', min: 0, max: 0.05, default: 0, step: 0.001 }
    ]
  },
  {
    type: 'lens-flare',
    name: 'Lens Flare',
    category: 'light',
    description: 'Sun glare with a streak and ghost rings toward the centre.',
    params: [
      { key: 'x', label: 'Light X', min: 0, max: 1, default: 0.25, step: 0.01 },
      { key: 'y', label: 'Light Y', min: 0, max: 1, default: 0.25, step: 0.01 },
      { key: 'intensity', label: 'Intensity', min: 0, max: 2, default: 1, step: 0.01 },
      { key: 'hue', label: 'Ghost hue', min: 0, max: 360, default: 30, step: 1, unit: 'deg' }
    ]
  },
  {
    type: 'bokeh',
    name: 'Bokeh Lights',
    category: 'light',
    description: 'Soft out-of-focus light discs drifting up.',
    animated: true,
    params: [
      amount(1),
      { key: 'size', label: 'Size', min: 0.02, max: 0.25, default: 0.1, step: 0.005 },
      { key: 'hue', label: 'Hue', min: 0, max: 360, default: 40, step: 1, unit: 'deg' },
      { key: 'speed', label: 'Drift', min: 0, max: 3, default: 1, step: 0.1 }
    ]
  },
  {
    type: 'light-rays',
    name: 'Light Rays',
    category: 'light',
    description: 'Soft beams fanning out from a light source.',
    animated: true,
    params: [
      { key: 'x', label: 'Source X', min: 0, max: 1, default: 0.3, step: 0.01 },
      { key: 'y', label: 'Source Y', min: -0.5, max: 1, default: -0.1, step: 0.01 },
      { key: 'intensity', label: 'Intensity', min: 0, max: 2, default: 0.8, step: 0.01 },
      { key: 'speed', label: 'Speed', min: 0, max: 3, default: 0.5, step: 0.05 }
    ]
  },
  {
    type: 'snow',
    name: 'Snow',
    category: 'particles',
    description: 'Snowflakes drifting down.',
    animated: true,
    params: [
      { key: 'density', label: 'Density', min: 0, max: 1, default: 0.5, step: 0.01 },
      { key: 'speed', label: 'Speed', min: 0, max: 1, default: 0.15, step: 0.01 },
      { key: 'size', label: 'Size', min: 0.002, max: 0.03, default: 0.012, step: 0.001 }
    ]
  },
  {
    type: 'rain',
    name: 'Rain',
    category: 'particles',
    description: 'Falling rain streaks.',
    animated: true,
    params: [
      { key: 'density', label: 'Density', min: 0, max: 1, default: 0.5, step: 0.01 },
      { key: 'speed', label: 'Speed', min: 0, max: 3, default: 1.2, step: 0.05 },
      { key: 'length', label: 'Length', min: 0.01, max: 0.1, default: 0.04, step: 0.005 }
    ]
  },
  {
    type: 'confetti',
    name: 'Confetti',
    category: 'particles',
    description: 'Colourful paper bits tumbling down.',
    animated: true,
    params: [
      { key: 'density', label: 'Density', min: 0, max: 1, default: 0.5, step: 0.01 },
      { key: 'speed', label: 'Speed', min: 0, max: 1, default: 0.25, step: 0.01 },
      { key: 'size', label: 'Size', min: 0.003, max: 0.03, default: 0.014, step: 0.001 }
    ]
  },
  {
    type: 'hearts',
    name: 'Floating Hearts',
    category: 'particles',
    description: 'Hearts floating upward.',
    animated: true,
    params: [
      { key: 'density', label: 'Density', min: 0, max: 1, default: 0.4, step: 0.01 },
      { key: 'speed', label: 'Speed', min: 0, max: 1, default: 0.12, step: 0.01 },
      { key: 'size', label: 'Size', min: 0.005, max: 0.05, default: 0.02, step: 0.001 },
      { key: 'hue', label: 'Hue', min: 0, max: 360, default: 350, step: 1, unit: 'deg' }
    ]
  },
  {
    type: 'sparkles',
    name: 'Sparkles',
    category: 'particles',
    description: 'Twinkling four-point stars.',
    animated: true,
    params: [
      { key: 'density', label: 'Density', min: 0, max: 1, default: 0.5, step: 0.01 },
      { key: 'rate', label: 'Twinkle', min: 0.1, max: 4, default: 1, step: 0.1, unit: 'hz' },
      { key: 'size', label: 'Size', min: 0.005, max: 0.08, default: 0.04, step: 0.001 },
      { key: 'hue', label: 'Hue (0 = gold)', min: 0, max: 360, default: 0, step: 1, unit: 'deg' }
    ]
  }
)

export const EFFECT_CATEGORIES: { id: EffectCategory; label: string }[] = [
  { id: 'color', label: 'Color' },
  { id: 'retro', label: 'Retro' },
  { id: 'light', label: 'Light' },
  { id: 'distort', label: 'Distort' },
  { id: 'blur', label: 'Blur' },
  { id: 'stylize', label: 'Stylize' },
  { id: 'motion', label: 'Motion' },
  { id: 'body', label: 'Body' },
  { id: 'frame', label: 'Frames' },
  { id: 'particles', label: 'Particles' }
]

// ---- Batch 3C: cutout stroke styles (MK-015) and stylize looks (FX-016)
EFFECTS.push(
  {
    type: 'body-offset',
    name: 'Offset Stroke',
    category: 'body',
    description: 'A coloured copy of a cut-out subject, sticker or text, shifted behind it (only shows outside the subject).',
    params: [
      { key: 'hue', label: 'Color', min: 0, max: 360, default: 330, step: 1, unit: 'deg' },
      { key: 'distance', label: 'Distance', min: 0, max: 0.1, default: 0.025, step: 0.001 },
      { key: 'angle', label: 'Angle', min: 0, max: 360, default: 45, step: 1, unit: 'deg' },
      { key: 'opacity', label: 'Opacity', min: 0, max: 1, default: 1, step: 0.01 }
    ]
  },
  {
    type: 'body-dashed',
    name: 'Dashed Outline',
    category: 'body',
    description: 'Dashed outline around a cut-out subject, sticker or text.',
    params: [
      { key: 'hue', label: 'Color', min: 0, max: 360, default: 50, step: 1, unit: 'deg' },
      { key: 'width', label: 'Width', min: 0.001, max: 0.03, default: 0.006, step: 0.001 },
      { key: 'dashes', label: 'Dashes', min: 4, max: 96, default: 32, step: 1 },
      { key: 'gap', label: 'Gap', min: 0, max: 0.9, default: 0.45, step: 0.01 }
    ]
  },
  {
    type: 'sketch',
    name: 'Pencil Sketch',
    category: 'stylize',
    description: 'Grey pencil lines on paper.',
    params: [
      { key: 'lines', label: 'Lines', min: 0, max: 4, default: 1.6, step: 0.01 },
      { key: 'shading', label: 'Shading', min: 0, max: 1, default: 0.35, step: 0.01 },
      amount()
    ]
  },
  {
    type: 'cartoon',
    name: 'Cartoon',
    category: 'stylize',
    description: 'Flat colour areas with dark ink outlines.',
    params: [
      { key: 'edges', label: 'Edges', min: 0, max: 1, default: 0.3, step: 0.01 },
      { key: 'levels', label: 'Levels', min: 2, max: 12, default: 5, step: 1 },
      amount()
    ]
  },
  {
    type: 'oil-paint',
    name: 'Oil Paint',
    category: 'stylize',
    description: 'Smooth painted brush areas that keep edges (Kuwahara filter).',
    params: [
      { key: 'brush', label: 'Brush', min: 0.001, max: 0.012, default: 0.005, step: 0.0005 },
      amount()
    ]
  }
)

const BY_TYPE = new Map(EFFECTS.map((e) => [e.type, e]))

export function effectDef(type: EffectType): EffectDef | undefined {
  return BY_TYPE.get(type)
}

/** A new effect instance with default parameters. */
export function createEffect(type: EffectType): Effect {
  const def = effectDef(type)
  return {
    id: createId('fx'),
    type,
    enabled: true,
    params: Object.fromEntries((def?.params ?? []).map((p) => [p.key, p.default]))
  }
}

/** Parameter value with the catalog default as fallback, clamped to its range. */
export function paramValue(type: EffectType, params: Record<string, number>, key: string): number {
  const d = effectDef(type)?.params.find((p) => p.key === key)
  const v = params[key]
  if (!d) return Number.isFinite(v) ? v : 0
  if (!Number.isFinite(v)) return d.default
  return Math.min(d.max, Math.max(d.min, v))
}
