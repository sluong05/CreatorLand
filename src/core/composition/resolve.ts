/**
 * Composition resolver: turns (project, time) into a flat, fully-evaluated
 * description of what is visible and audible.
 *
 * THIS IS THE PREVIEW/EXPORT PARITY CONTRACT. The preview compositor and the
 * exporter must both draw from `resolveFrame` / `resolveAudio` rather than
 * reading clip fields directly, so keyframes, animations, transitions, fit
 * modes, solo/mute and speed mapping are interpreted in exactly one place.
 *
 * Everything returned is in canvas pixels of the project resolution; a
 * renderer working at a different preview resolution scales uniformly.
 */
import { maskWithDefaults } from '../mask/shapes'
import { pointsAt } from '../mask/penOps'
import { activeExtraMasks, EXTRA_MASK_ANIMATED } from '../mask/combine'
import { applyEasing, evaluateProperty } from '../model/keyframes'
import { clipDuckEnvelope, createDuckEnvelope, DEFAULT_DUCKING, duckGain, sanitizeDucking, type DuckEnvelope } from '../audio/ducking'
import { clipSpeechSpans } from '../audio/speech'
import { activeBands } from '../audio/eq'
import { findLoudness, normalizeGain } from '../audio/loudness'
import { crossfadeGain, fadeGain, type CrossfadeSpan } from '../audio/envelope'
import { normalizeVoiceEffect } from '../audio/voiceEffects'
import { curvedSourceOffset, instantSpeed } from '../speed/speedCurve'
import { DEFAULT_SHUTTER, frameMix, motionBlurSamples, shutterDuration, type FrameMixEntry, type LayerMotionBlur } from './temporal'
import { clipEnd, isVisualTrackKind, sequenceContent } from '../model/queries'
import { clamp, usToSeconds, type Micros } from '../model/time'
import { estimateMeasure, layoutText } from '../text/layout'
import { comboMotion, effectMotion, inOutMotion, isComboPreset, loopMotion } from '../effects/animations'
import { extendedTransitionStyle } from '../effects/transitions'
import { isPhotoFrame } from './photoFrame'
import { applyTransitionParams, transitionProgress } from '../effects/transitionParams'
import { COLOR_ANIMATABLE_PATHS, createColorGrade, gradeIsNeutral, HSL_HUES, WHEELS } from '../effects/colorGrade'
import type { ClipCutout, PhotoFrame } from '../model/types'
import type {
  AnimationPreset,
  AudibleClip,
  BlendMode,
  CompoundClip,
  Border,
  CanvasBackground,
  ChromaKey,
  Clip,
  ColorAdjustments,
  ColorGrade,
  Crop,
  Effect,
  EqBand,
  ExtraMask,
  FilterRef,
  LumaKey,
  Id,
  Mask,
  MatteRefine,
  MediaAsset,
  Project,
  Shadow,
  ShapeProps,
  TextProps,
  TrackMatte,
  Transition,
  TransitionType,
  VisualClip,
  VideoClip,
  VoiceEffect
} from '../model/types'
import { stabilizeAt, type StabilizeTransform } from '../stabilize/stabilize'
import { clipDerivedVideo } from '../media/derivedVideo'
import { wordAnimState, type WordAnimState } from '../text/words'
import { isCharPreset, type TextCharAnim } from '../text/charAnim'
import { textPropsAt } from '../text/textKeyframes'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LayerBox {
  /** Center of the layer in canvas px. */
  cx: number
  cy: number
  /** Size of the layer box in canvas px (after fit, crop and scale; before rotation). */
  width: number
  height: number
  /** Degrees clockwise. */
  rotation: number
  flipH: boolean
  flipV: boolean
}

/** Effect of an in-progress transition on one of its two layers. */
export interface TransitionStyle {
  type: TransitionType
  /** 0..1 through the transition. */
  progress: number
  role: 'from' | 'to'
  /** Multiplies layer opacity. */
  opacityMul: number
  /** Offset as a fraction of canvas size. */
  offsetX: number
  offsetY: number
  scaleMul: number
  /** Gaussian blur radius as fraction of canvas height. */
  blur: number
  /** Visible region of the layer (fractions of the CANVAS) for wipes. */
  reveal: { left: number; top: number; right: number; bottom: number }
  /** Solid color overlay (fade to black/white) drawn on top of the layer with `tintAmount` alpha. */
  tintColor: string | null
  tintAmount: number
  /** Extra rotation in degrees (spin). */
  rotation: number
  /** Shaped reveal of the layer over the canvas (iris, clock, diagonal, blinds). */
  shape: { kind: 'circle' | 'clock' | 'diagonal' | 'blinds'; progress: number } | null
  /** Pixel effects applied after the clip's own (glitch, pixelate, whip blur). */
  effects: { type: Effect['type']; params: Record<string, number> }[]
  /**
   * Shader transition (film burn, ink, ripple, ...): the compositor draws both
   * clips into buffers and blends them with a two-input kernel
   * (core/effects/shaderTransitions.ts). Both layers keep full opacity here.
   */
  shader: boolean
}

export interface VisualLayer {
  clipId: Id
  trackId: Id
  type: VisualClip['type']
  /** Draw order: layers are returned sorted bottom-to-top. */
  z: number
  mediaId?: Id
  /** For video: the source time (µs) to display. */
  sourceTime?: Micros
  /** Animated images: time (µs) into one loop of the animation to display (core/model/types.ts `MediaAsset.animation`). */
  imageTime?: Micros
  /** For stabilized video: how the picture moves inside its box at this frame (core/stabilize). */
  stabilize?: StabilizeTransform
  /**
   * Video only: blend these source frames instead of showing `sourceTime` alone
   * (smooth slow-mo, speed blur; see temporal.ts). At least two entries.
   */
  frameMix?: FrameMixEntry[]
  /**
   * Video decoded from a derived file instead of the media (noise reduction,
   * optical-flow slow-mo; core/media/derivedVideo.ts). `sourceTime` and
   * `frameMix` times are then in that file's time: source time − `offset`.
   */
  variant?: { path: string; offset: Micros; fps?: number }
  /** Motion blur: average the drawn layer over these shutter samples (see temporal.ts). */
  motionBlur?: LayerMotionBlur
  /** Intrinsic source size in px (media size, or measured text/shape size). */
  sourceWidth: number
  sourceHeight: number
  box: LayerBox
  crop: Crop
  opacity: number
  blendMode: BlendMode
  cornerRadius: number
  border: Border
  shadow: Shadow
  backgroundColor: string | null
  /** Decorative frame around the picture (PH-018). */
  photoFrame?: PhotoFrame
  mask: Mask
  /** Extra masks combined with `mask` (MK-017), evaluated at this frame; absent = none. */
  masks?: ExtraMask[]
  /** Track matte (MK-020): `matteLayer` is the layer above, used as this layer's matte and not drawn itself. */
  trackMatte?: TrackMatte
  matteLayer?: VisualLayer
  chromaKey: ChromaKey
  /** Luma key (MK-021), evaluated; absent = off. */
  lumaKey?: LumaKey
  /** Edge refinement of the layer's alpha (video/image), canvas px; absent when neutral. */
  matte?: MatteRefine
  adjustments: ColorAdjustments
  /** HSL / curves / wheels evaluated at this frame; null = neutral. */
  color: ColorGrade | null
  filter: FilterRef | null
  /** Imported LUT slot (applied before `filter`); null = none. */
  lut?: FilterRef | null
  /** LUT slot + filter before the adjustments (CO-025). */
  filterFirst?: boolean
  effects: Effect[]
  text?: TextProps
  /** Text only: fraction (0..1) of characters visible (typewriter animation). 1 = all. */
  textReveal?: number
  /** Text only: which caption word is being spoken (animated caption styles; see core/text/words.ts). */
  wordAnim?: WordAnimState
  /** Text only: canvas width (px) the text was laid out against (wrapWidth is a fraction of it). */
  textCanvasWidth?: number
  /** Text only: running per-character / per-word In or Out animation (core/text/charAnim.ts). */
  textCharAnim?: TextCharAnim
  shape?: ShapeProps
  transition?: TransitionStyle
  /** Clip-local time in seconds (drives animated effects). */
  time: number
  /**
   * Compound clips: the nested sequence resolved at this frame (its layers'
   * clip ids are prefixed `<compoundId>/` so they are unique per instance).
   * The compositor draws it to a canvas-sized picture used as this layer's source.
   */
  nested?: ResolvedFrame
  /** Layers from inside a compound clip: the clip they come from (its id is not a key of `project.clips`). */
  srcClip?: VisualClip
  /**
   * How fast clip-local time advances per timeline second (1 normally). Below 1
   * while a transition eases the clip in or out (see `transitionClock`); the
   * live preview multiplies the decoder's playback rate by it.
   */
  timeRate: number
}

export interface ResolvedFrame {
  time: Micros
  width: number
  height: number
  background: CanvasBackground
  layers: VisualLayer[]
}

export interface ResolveOptions {
  /**
   * Measures a text block in canvas px. Preview and export must pass the SAME
   * implementation (the canvas-based one in the renderer) so text boxes match.
   * Defaults to a rough estimate, adequate for tests.
   */
  measureText?: (text: TextProps, canvasHeight: number, canvasWidth: number) => { width: number; height: number }
  /** Internal: sequences being resolved around this one (compound clips; cycle / depth guard). */
  sequenceChain?: readonly Id[]
}

/** Hard stop for nesting while resolving (corrupt files); editing allows less (core/timeline/compound.ts). */
const MAX_RESOLVE_DEPTH = 16

/**
 * The project as a timeline view of nested sequence `id` (compound clips): its
 * own tracks / clips / transitions / markers, same media and settings.
 * `unityMaster` sets master volume to 1 (the parent applies it once).
 */
export function nestedView(p: Project, id: Id, unityMaster = false): Project | null {
  const s = sequenceContent(p, id)
  if (!s) return null
  if (s === p) return p
  const settings = unityMaster ? { ...p.settings, masterVolume: 1 } : p.settings
  return { ...p, settings, tracks: s.tracks, clips: s.clips, transitions: s.transitions, markers: s.markers ?? [], range: null, openSequences: undefined }
}

/** Sequence time (µs) a compound clip shows at clip-local time `local`. */
export function compoundTimeAt(clip: Pick<CompoundClip, 'sourceIn' | 'speed'>, local: Micros): Micros {
  return Math.max(0, Math.round(clip.sourceIn + local * clip.speed))
}

/** Every layer of a frame, including the layers inside compound clips (depth first). */
export function flattenLayers(frame: ResolvedFrame, out: VisualLayer[] = []): VisualLayer[] {
  for (const l of frame.layers) {
    out.push(l)
    if (l.nested) flattenLayers(l.nested, out)
    // Track matte sources (MK-020) are drawn too, just not on their own.
    if (l.matteLayer) {
      out.push(l.matteLayer)
      if (l.matteLayer.nested) flattenLayers(l.matteLayer.nested, out)
    }
  }
  return out
}

/**
 * The stand-in layer a frame source is asked for to get a canvas background
 * photo (VE-024): an image layer with only `mediaId` set (sources key images by media).
 */
export function backgroundImageLayer(mediaId: Id): VisualLayer {
  return { type: 'image', mediaId, clipId: '', trackId: '' } as unknown as VisualLayer
}

/** The clip a layer comes from (layers inside compound clips carry it themselves). */
export function layerClip(p: Project, layer: Pick<VisualLayer, 'clipId' | 'srcClip'>): Clip | undefined {
  return layer.srcClip ?? p.clips[layer.clipId]
}

function prefixLayer(l: VisualLayer, view: Project, prefix: Id, rate: number): VisualLayer {
  return {
    ...l,
    clipId: `${prefix}/${l.clipId}`,
    srcClip: l.srcClip ?? (view.clips[l.clipId] as VisualClip | undefined),
    timeRate: l.timeRate * rate,
    nested: l.nested ? { ...l.nested, layers: l.nested.layers.map((x) => prefixLayer(x, view, prefix, rate)) } : undefined
  }
}

/** The nested frame of a compound clip at clip-local time `local`, or null (missing / cycle / too deep). */
function resolveCompound(p: Project, clip: CompoundClip, local: Micros, rate: number, opts: ResolveOptions): ResolvedFrame | null {
  const chain = opts.sequenceChain ?? (p.openSequences ?? []).map((f) => f.sequenceId)
  if (chain.length >= MAX_RESOLVE_DEPTH || chain.includes(clip.sequenceId)) return null
  const view = nestedView(p, clip.sequenceId)
  if (!view || view === p) return null
  const f = resolveFrame(view, compoundTimeAt(clip, local), { ...opts, sequenceChain: [...chain, clip.sequenceId] })
  const k = clip.speed * rate
  return { ...f, layers: f.layers.map((l) => prefixLayer(l, view, clip.id, k)) }
}

// ---------------------------------------------------------------------------
// Source time mapping
// ---------------------------------------------------------------------------

/** Time into an animated image's loop at clip-local time `local` (it loops for as long as the clip lasts). */
export function animatedImageTime(local: Micros, loop: Micros): Micros {
  if (!(loop > 0)) return 0
  const t = Math.round(local) % Math.round(loop)
  return t < 0 ? t + Math.round(loop) : t
}

/**
 * Source-media time shown/heard at timeline time `t` for a media clip.
 * Accounts for speed, reverse and freeze frames, clamped to the media.
 */
export function sourceTimeAt(clip: AudibleClip, t: Micros, media?: MediaAsset): Micros {
  const local = clamp(t - clip.start, 0, clip.duration)
  let st: number
  if (clip.type === 'video' && clip.freezeFrame) st = clip.sourceIn
  else if (clip.speedCurve) {
    // Smooth speed ramp: see core/speed/speedCurve.ts.
    const off = curvedSourceOffset(clip, local)
    st = clip.reverse ? clip.sourceIn + clip.duration * clip.speed - off : clip.sourceIn + off
  } else if (clip.reverse) st = clip.sourceIn + (clip.duration - local) * clip.speed
  else st = clip.sourceIn + local * clip.speed
  const max = media ? Math.max(0, media.duration - 1) : Number.MAX_SAFE_INTEGER
  return Math.round(clamp(st, 0, max))
}

// ---------------------------------------------------------------------------
// Visual
// ---------------------------------------------------------------------------

/** Text block size using a rough glyph-width estimate (tests / headless). Wrapping included. */
export function estimateTextSize(text: TextProps, canvasHeight: number, canvasWidth = (canvasHeight * 16) / 9): { width: number; height: number } {
  const l = layoutText(text, canvasWidth, canvasHeight, estimateMeasure(text, canvasHeight))
  return { width: l.width, height: l.height }
}

/** Size a (cropped) source of visW×visH gets in a W×H canvas under a fit mode, before `scale`. */
export function fittedSize(fit: VisualClip['visual']['fit'], visW: number, visH: number, W: number, H: number): { width: number; height: number } {
  switch (fit) {
    case 'fit': {
      const s = Math.min(W / visW, H / visH)
      return { width: visW * s, height: visH * s }
    }
    case 'fill': {
      const s = Math.max(W / visW, H / visH)
      return { width: visW * s, height: visH * s }
    }
    case 'stretch':
      return { width: W, height: H }
    default:
      return { width: visW, height: visH }
  }
}

function intrinsicSize(p: Project, clip: VisualClip, opts: ResolveOptions, local: Micros = 0): { w: number; h: number } {
  const W = p.settings.width
  const H = p.settings.height
  if (clip.type === 'video' || clip.type === 'image') {
    const m = p.media[clip.mediaId]
    let w = m?.width ?? W
    let h = m?.height ?? H
    if (m?.rotation === 90 || m?.rotation === 270) [w, h] = [h, w]
    return { w, h }
  }
  if (clip.type === 'text') {
    const s = (opts.measureText ?? estimateTextSize)(textPropsAt(clip, local), H, W)
    return { w: s.width, h: s.height }
  }
  return { w: W, h: H }
}

/** Evaluate a numeric property honoring keyframes (clip-local time). */
function ev(clip: Clip, path: string, local: Micros): number {
  return evaluateProperty(clip, path, local) ?? 0
}

/** Extra masks (MK-017) with keyframed geometry evaluated at `local`. */
function extraMasksAt(clip: VisualClip, local: Micros): { masks?: ExtraMask[] } {
  const list = activeExtraMasks(clip.visual.masks)
  if (!list.length) return {}
  return {
    masks: list.map((m) => {
      const full = { ...maskWithDefaults(m), id: m.id, mode: m.mode }
      for (const k of EXTRA_MASK_ANIMATED) {
        const v = evaluateProperty(clip, `visual.masks.${m.id}.${k}`, local)
        if (typeof v === 'number' && Number.isFinite(v)) full[k] = v
      }
      return full
    })
  }
}

/** The clip's color grade with keyframed HSL / wheel values evaluated, or null when neutral. */
function resolveColorGrade(clip: Clip, local: Micros): ColorGrade | null {
  if (!('visual' in clip)) return null
  const base = clip.visual.color
  if (!base && !COLOR_ANIMATABLE_PATHS.some((p) => clip.keyframes[p]?.length)) return null
  const g = createColorGrade()
  if (base?.curves) g.curves = base.curves
  for (const h of HSL_HUES) {
    const a = g.hsl[h.key]
    a.hue = ev(clip, `visual.color.hsl.${h.key}.hue`, local)
    a.saturation = ev(clip, `visual.color.hsl.${h.key}.saturation`, local)
    a.lightness = ev(clip, `visual.color.hsl.${h.key}.lightness`, local)
  }
  for (const w of WHEELS) {
    const o = (g.wheels[w] ??= { x: 0, y: 0, luma: 0 })
    o.x = ev(clip, `visual.color.wheels.${w}.x`, local)
    o.y = ev(clip, `visual.color.wheels.${w}.y`, local)
    o.luma = ev(clip, `visual.color.wheels.${w}.luma`, local)
  }
  return gradeIsNeutral(g) ? null : g
}

interface AnimState {
  opacity: number
  dx: number
  dy: number
  scale: number
  /** Fraction of text characters shown (typewriter). */
  reveal: number
  /** Degrees (loop animations, shake). */
  rotation: number
  /** Extra layer blur from In/Out/Combo presets (Adjust > Blur units); absent = 0. */
  blur?: number
}

function presetAt(preset: AnimationPreset, p: number, entering: boolean): AnimState {
  // p goes 0 -> 1 as the animation runs. For "in" the layer arrives; for "out" it leaves.
  const k = entering ? 1 - p : p // amount "away" from rest
  const q = 1 - k // amount "present"
  const base: AnimState = { opacity: 1, dx: 0, dy: 0, scale: 1, reveal: 1, rotation: 0 }
  // Per-character presets move the glyphs, not the layer (see textCharAnimAt).
  if (isCharPreset(preset)) return base
  switch (preset) {
    case 'fade':
      return { ...base, opacity: q }
    case 'slide-left':
      return { ...base, dx: entering ? k : -k }
    case 'slide-right':
      return { ...base, dx: entering ? -k : k }
    case 'slide-up':
      return { ...base, dy: entering ? k : -k }
    case 'slide-down':
      return { ...base, dy: entering ? -k : k }
    case 'zoom-in':
      return { ...base, opacity: q, scale: 1 - 0.5 * k }
    case 'zoom-out':
      return { ...base, opacity: q, scale: 1 + 0.5 * k }
    case 'pop':
      return { ...base, opacity: Math.min(1, q * 2), scale: 0.5 + 0.5 * q + 0.25 * Math.sin(Math.PI * q) }
    case 'rise':
      return { ...base, opacity: q, dy: entering ? 0.06 * k : -0.06 * k }
    case 'typewriter':
      return { ...base, reveal: q }
    default: {
      const m = inOutMotion(preset, k, entering)
      return m ? { ...m, reveal: 1 } : base
    }
  }
}

/** The per-character In / Out animation running at `local`, if any (linear progress; glyphs ease themselves). */
export function textCharAnimAt(clip: VisualClip, local: Micros): TextCharAnim | undefined {
  if (clip.type !== 'text') return undefined
  const v = clip.visual
  const a = v.animationIn
  if (a && isCharPreset(a.preset) && a.duration > 0 && local < a.duration) return { preset: a.preset, progress: clamp(local / a.duration, 0, 1), entering: true }
  const o = v.animationOut
  if (o && isCharPreset(o.preset) && o.duration > 0) {
    const outStart = clip.duration - o.duration
    if (local >= outStart) return { preset: o.preset, progress: clamp((local - outStart) / o.duration, 0, 1), entering: false }
  }
  return undefined
}

function animationAt(clip: VisualClip, local: Micros): AnimState {
  const out: AnimState = { opacity: 1, dx: 0, dy: 0, scale: 1, reveal: 1, rotation: 0 }
  const combine = (a: AnimState) => {
    out.opacity *= a.opacity
    out.dx += a.dx
    out.dy += a.dy
    out.scale *= a.scale
    out.reveal = Math.min(out.reveal, a.reveal)
    out.rotation += a.rotation
    if (a.blur) out.blur = (out.blur ?? 0) + a.blur
  }
  // Typewriter reveals at a constant rate; everything else eases.
  const ease = (preset: AnimationPreset, e: 'ease-in' | 'ease-out', x: number) => (preset === 'typewriter' ? clamp(x, 0, 1) : applyEasing(e, x))
  const v = clip.visual
  if (v.animationIn && v.animationIn.preset !== 'none' && v.animationIn.duration > 0 && local < v.animationIn.duration) {
    combine(presetAt(v.animationIn.preset, ease(v.animationIn.preset, 'ease-out', local / v.animationIn.duration), true))
  }
  const outStart = clip.duration - (v.animationOut?.duration ?? 0)
  if (v.animationOut && v.animationOut.preset !== 'none' && v.animationOut.duration > 0 && local >= outStart) {
    combine(presetAt(v.animationOut.preset, ease(v.animationOut.preset, 'ease-in', (local - outStart) / v.animationOut.duration), false))
  }
  if (v.animationLoop && v.animationLoop.preset === 'ken-burns') {
    const p = clip.duration > 0 ? local / clip.duration : 0
    out.scale *= 1 + 0.15 * p
    out.dx += 0.03 * p
    out.dy += 0.02 * p
  } else if (v.animationLoop && isComboPreset(v.animationLoop.preset)) {
    combine({ ...comboMotion(v.animationLoop.preset, clip.duration > 0 ? local / clip.duration : 0, usToSeconds(local)), reveal: 1 })
  } else if (v.animationLoop && v.animationLoop.preset !== 'none') {
    combine({ ...loopMotion(v.animationLoop.preset, usToSeconds(local), usToSeconds(v.animationLoop.duration)), reveal: 1 })
  }
  if (v.effects.length) combine({ ...effectMotion(v.effects, usToSeconds(local)), reveal: 1 })
  return out
}

const FULL_REVEAL = { left: 0, top: 0, right: 1, bottom: 1 }

export function transitionStyle(type: TransitionType, progress: number, role: 'from' | 'to'): TransitionStyle {
  const p = clamp(progress, 0, 1)
  const base: TransitionStyle = {
    type,
    progress: p,
    role,
    opacityMul: 1,
    offsetX: 0,
    offsetY: 0,
    scaleMul: 1,
    blur: 0,
    reveal: FULL_REVEAL,
    tintColor: null,
    tintAmount: 0,
    rotation: 0,
    shape: null,
    effects: [],
    shader: false
  }
  const from = role === 'from'
  switch (type) {
    case 'cross-dissolve':
      // "to" is drawn over "from" with rising alpha.
      return { ...base, opacityMul: from ? 1 : p }
    case 'fade-black':
    case 'fade-white': {
      const color = type === 'fade-black' ? '#000000' : '#ffffff'
      // First half: from fades to color. Second half: to fades in from color.
      if (from) return { ...base, opacityMul: p < 0.5 ? 1 : 0, tintColor: color, tintAmount: p < 0.5 ? p * 2 : 1 }
      return { ...base, opacityMul: p < 0.5 ? 0 : 1, tintColor: color, tintAmount: p < 0.5 ? 1 : 2 - p * 2 }
    }
    case 'slide-left':
      return from ? base : { ...base, offsetX: 1 - p }
    case 'slide-right':
      return from ? base : { ...base, offsetX: -(1 - p) }
    case 'push-left':
      return { ...base, offsetX: from ? -p : 1 - p }
    case 'push-right':
      return { ...base, offsetX: from ? p : -(1 - p) }
    case 'wipe-left':
      return from ? base : { ...base, reveal: { left: 1 - p, top: 0, right: 1, bottom: 1 } }
    case 'wipe-right':
      return from ? base : { ...base, reveal: { left: 0, top: 0, right: p, bottom: 1 } }
    case 'zoom':
      return from ? { ...base, scaleMul: 1 + p, opacityMul: 1 - p } : { ...base, scaleMul: 0.5 + 0.5 * p, opacityMul: p }
    case 'blur': {
      const b = 0.03 * (from ? p : 1 - p)
      return { ...base, blur: b, opacityMul: from ? 1 : p }
    }
    default:
      return extendedTransitionStyle(base, type, p, from) ?? { ...base, opacityMul: from ? 1 : p }
  }
}

/** A transition's style at linear progress `progress`, with its easing (TR-017) and options (TR-016). */
export function styleForTransition(tr: Pick<Transition, 'type' | 'params' | 'easing'>, progress: number, role: 'from' | 'to'): TransitionStyle {
  return applyTransitionParams(transitionStyle(tr.type, transitionProgress(tr, progress), role), tr.type, tr.params)
}

export interface TransitionWindow {
  start: Micros
  end: Micros
  cut: Micros
}

export function transitionWindow(tr: Transition, p: Project): TransitionWindow | null {
  const b = p.clips[tr.toClipId]
  if (!b) return null
  const cut = b.start
  return { start: cut - Math.floor(tr.duration / 2), end: cut + Math.ceil(tr.duration / 2), cut }
}

/** Clip-local time (µs) and its rate (local µs per timeline µs). */
export interface ClipClock {
  local: Micros
  rate: number
  /**
   * Clip-local time of the media frame to show, when it differs from `local`:
   * inside a transition the picture may play into the source footage beyond
   * the cut (handles), i.e. below 0 or past the clip's duration. `local`
   * stays within the clip (keyframes, effects, animations).
   */
  source?: Micros
}

/**
 * Local µs advanced after `e` µs of a `D` µs window when only `A` µs of
 * footage is available: 1x while it lasts, then ease to a stop exactly on the
 * last available frame at the window's end (rate continuous). Returns the
 * position and the rate.
 */
function handleEase(e: number, D: number, A: number): { pos: number; rate: number } {
  if (A >= D) return { pos: e, rate: 1 }
  if (A >= D / 2) {
    // 1x for `s` µs, then decelerate linearly to 0 over the remaining T = D - s (covers T / 2).
    const s = 2 * A - D
    if (e <= s) return { pos: e, rate: 1 }
    const T = Math.max(1, D - s)
    const x = e - s
    return { pos: s + x - (x * x) / (2 * T), rate: Math.max(0, 1 - x / T) }
  }
  // Less than half the window: start below 1x and ease to a stop (f(0)=0, f(D)=A, f'(D)=0).
  const v = e / D
  const k = 2 * Math.max(0, A)
  return { pos: k * v - (A > 0 ? A * v * v : 0), rate: Math.max(0, (k - 2 * A * v) / D) }
}

/**
 * Clip-local time while a transition overlaps the clip's edge.
 *
 * A transition is centered on the cut. Where the source has footage beyond
 * the cut ("handles": `handle` timeline µs of unused media after the
 * outgoing clip / before the incoming clip, see `videoHandle`), the picture
 * plays on at 1x into it, exactly like the audio crossfade
 * (`applyTransitionCrossfades`), so picture and sound stay in sync through
 * the transition (TR-014, AU-006). Without (enough) handle footage, holding
 * the edge frame would freeze the picture mid-transition (very visible on
 * spin and circle), so the clip plays at 1x as long as its footage allows and
 * then eases to a stop on its last available frame at the window's far end
 * (incoming: mirrored, starting from rest). Playback speed is continuous and
 * the footage never leaves the source's available range.
 *
 * `role` is the clip's side of the transition; `w` its window.
 */
export function transitionClock(clip: Pick<VisualClip, 'start' | 'duration'>, t: Micros, role: 'from' | 'to', w: TransitionWindow, handle: Micros = 0): ClipClock {
  const D = Math.max(1, w.end - w.start)
  const last = Math.max(0, clip.duration - 1)
  const h = Math.max(0, Number.isFinite(handle) ? handle : 0)
  if (role === 'from') {
    const l0 = clamp(w.start - clip.start, 0, last)
    const e = clamp(t - w.start, 0, D)
    const r = handleEase(e, D, clip.duration - l0 + h)
    const src = Math.round(clamp(l0 + r.pos, 0, last + h))
    const local = Math.min(src, last)
    return src === local ? { local, rate: r.rate } : { local, rate: r.rate, source: src }
  }
  const lEnd = clamp(w.end - clip.start, 0, last)
  const e = clamp(w.end - t, 0, D)
  const r = handleEase(e, D, lEnd + h)
  const src = Math.round(clamp(lEnd - r.pos, -h, last))
  const local = Math.max(src, 0)
  return src === local ? { local, rate: r.rate } : { local, rate: r.rate, source: src }
}

/**
 * Timeline µs of unused source footage a video clip's PICTURE can use beyond
 * its cut in a transition (after it when `after`, else before it). 0 when the
 * clip isn't plain forward footage (reverse, speed ramp, freeze frame, a
 * derived render that only covers the clip) or isn't adjacent to the cut.
 * Mirrors `sourceHandle` (audio), so both sides of a transition stay in sync.
 */
export function videoHandle(p: Project, clip: Clip, after: boolean, w?: TransitionWindow): Micros {
  if (clip.type !== 'video') return 0
  if (w && Math.abs((after ? clipEnd(clip) : clip.start) - w.cut) > XFADE_ADJACENT_TOLERANCE) return 0
  if (clip.noiseReduction || clip.slowMo === 'flow' || clip.deflicker) return 0
  const h = sourceHandle(p, clip, after)
  return Number.isFinite(h) ? h : 0
}

function clockFor(p: Project, clip: VisualClip, t: Micros, role: 'from' | 'to', w: TransitionWindow): ClipClock {
  return transitionClock(clip, t, role, w, videoHandle(p, clip, role === 'from', w))
}

/**
 * Source time of a video clip's picture at clip-local time `src` (may lie in
 * the handles, outside 0..duration; only for plain forward clips, see
 * `videoHandle`).
 */
function sourceTimeAtLocal(clip: AudibleClip, src: Micros, media?: MediaAsset): Micros {
  if (src >= 0 && src <= clip.duration) return sourceTimeAt(clip, clip.start + src, media)
  const max = media ? Math.max(0, media.duration - 1) : Number.MAX_SAFE_INTEGER
  return Math.round(clamp(clip.sourceIn + src * clip.speed, 0, max))
}

/** Source time a video clip's picture shows at timeline time `t`, counting transitions (and their handles). */
export function videoSourceTimeAt(p: Project, clip: VideoClip, t: Micros): Micros {
  const c = clockAt(clip, t, transitionAt(p, clip, t))
  return sourceTimeAtLocal(clip, c.source ?? c.local, p.media[clip.mediaId])
}

/** The timeline time a clip first appears, counting a transition into it. */
export function visibleStart(p: Project, clip: Pick<VisualClip, 'id' | 'start'>): Micros {
  let s = clip.start
  for (const tr of Object.values(p.transitions)) {
    if (tr.toClipId !== clip.id) continue
    const w = transitionWindow(tr, p)
    if (w) s = Math.min(s, w.start)
  }
  return s
}

interface ActiveTransition {
  style: TransitionStyle
  clock: ClipClock
}

/** The active transition (style + clock) of a clip at time `t`, if any. */
function transitionAt(p: Project, clip: VisualClip, t: Micros): ActiveTransition | undefined {
  for (const tr of Object.values(p.transitions)) {
    if (tr.fromClipId !== clip.id && tr.toClipId !== clip.id) continue
    const w = transitionWindow(tr, p)
    if (!w || t < w.start || t >= w.end) continue
    const role = tr.fromClipId === clip.id ? 'from' : 'to'
    const progress = (t - w.start) / Math.max(1, w.end - w.start)
    return { style: styleForTransition(tr, progress, role), clock: clockFor(p, clip, t, role, w) }
  }
  return undefined
}

function clockAt(clip: VisualClip, t: Micros, active: ActiveTransition | undefined): ClipClock {
  return active ? active.clock : { local: clamp(t - clip.start, 0, Math.max(0, clip.duration - 1)), rate: 1 }
}

/**
 * Zoom that lets a w:h picture (aspect `a` = w/h) rotated by `deg` still cover
 * its unrotated box: max(|cos| + |sin|/a, |cos| + |sin|·a) (VE-012).
 */
export function straightenCover(deg: number, a: number): number {
  const r = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(r))
  const s = Math.abs(Math.sin(r))
  const ar = a > 0 && Number.isFinite(a) ? a : 1
  return Math.max(c + s / ar, c + s * ar)
}

/** Layer crop and box at clip-local time `local` (canvas px). `src` = intrinsic size. */
function layerGeometry(p: Project, clip: VisualClip, local: Micros, transition: TransitionStyle | undefined, src: { w: number; h: number }): { crop: Crop; box: LayerBox; reveal: number } {
  const W = p.settings.width
  const H = p.settings.height
  const v = clip.visual
  const crop: Crop = {
    left: clamp(ev(clip, 'visual.crop.left', local), 0, 1),
    top: clamp(ev(clip, 'visual.crop.top', local), 0, 1),
    right: clamp(ev(clip, 'visual.crop.right', local), 0, 1),
    bottom: clamp(ev(clip, 'visual.crop.bottom', local), 0, 1)
  }
  const visW = Math.max(1, src.w * Math.max(0.001, 1 - crop.left - crop.right))
  const visH = Math.max(1, src.h * Math.max(0.001, 1 - crop.top - crop.bottom))
  const { width: bw, height: bh } = fittedSize(v.fit, visW, visH, W, H)
  const anim = animationAt(clip, local)
  const tScale = transition?.scaleMul ?? 1
  const sx = ev(clip, 'visual.transform.scaleX', local) * anim.scale * tScale
  const sy = ev(clip, 'visual.transform.scaleY', local) * anim.scale * tScale
  const x = ev(clip, 'visual.transform.x', local) + anim.dx + (transition?.offsetX ?? 0)
  const y = ev(clip, 'visual.transform.y', local) + anim.dy + (transition?.offsetY ?? 0)
  const box: LayerBox = {
    cx: x * W,
    cy: y * H,
    width: bw * sx,
    height: bh * sy,
    rotation: ev(clip, 'visual.transform.rotation', local) + anim.rotation + (transition?.rotation ?? 0),
    flipH: v.transform.flipH,
    flipV: v.transform.flipV
  }
  // Straighten (VE-012): extra rotation + the zoom that keeps the box covered.
  const straighten = clamp(evaluateProperty(clip, 'visual.transform.straighten', local) ?? 0, -45, 45)
  if (Math.abs(straighten) > 1e-6 && box.width && box.height) {
    const k = straightenCover(straighten, Math.abs(box.width) / Math.abs(box.height))
    box.width *= k
    box.height *= k
    box.rotation += straighten
  }
  // Edge anchoring: transform.x names the left/right edge for aligned text.
  if (clip.type === 'text' && clip.text.anchor === 'align' && clip.text.align !== 'center') {
    const half = (Math.abs(box.width) / 2) * (clip.text.align === 'left' ? 1 : -1)
    const rad = (box.rotation * Math.PI) / 180
    box.cx += half * Math.cos(rad)
    box.cy += half * Math.sin(rad)
  }
  return { crop, box, reveal: anim.reveal }
}

function buildLayer(p: Project, clip: VisualClip, t: Micros, z: number, opts: ResolveOptions, active?: ActiveTransition): VisualLayer {
  const W = p.settings.width
  const H = p.settings.height
  const transition = active?.style
  // Clip-local time; inside a transition window it eases instead of holding the edge frame.
  const local = active ? active.clock.local : clamp(t - clip.start, 0, Math.max(0, clip.duration - 1))
  const v = clip.visual
  const src = intrinsicSize(p, clip, opts, local)
  const { crop, box, reveal } = layerGeometry(p, clip, local, transition, src)
  const animState = animationAt(clip, local)
  const anim = { opacity: animState.opacity, reveal, blur: animState.blur ?? 0 }
  const adjMix = typeof v.adjustMix === 'number' && Number.isFinite(v.adjustMix) ? Math.min(1, Math.max(0, v.adjustMix)) : 1
  const layer: VisualLayer = {
    clipId: clip.id,
    trackId: clip.trackId,
    type: clip.type,
    z,
    sourceWidth: src.w,
    sourceHeight: src.h,
    box,
    crop,
    opacity: clamp(ev(clip, 'visual.opacity', local) * anim.opacity * (transition?.opacityMul ?? 1), 0, 1),
    blendMode: v.blendMode,
    cornerRadius: v.cornerRadius,
    border: v.border,
    shadow: v.shadow,
    backgroundColor: v.backgroundColor,
    ...(v.photoFrame && isPhotoFrame(v.photoFrame) && (clip.type === 'image' || clip.type === 'video') ? { photoFrame: v.photoFrame } : {}),
    mask: {
      ...maskWithDefaults(v.mask),
      points: v.mask.shape === 'pen' ? pointsAt(clip, local) : (v.mask.points ?? []),
      expansion: ev(clip, 'visual.mask.expansion', local),
      roundness: ev(clip, 'visual.mask.roundness', local),
      innerRadius: evaluateProperty(clip, 'visual.mask.innerRadius', local) ?? 0.45,
      centerX: ev(clip, 'visual.mask.centerX', local),
      centerY: ev(clip, 'visual.mask.centerY', local),
      width: ev(clip, 'visual.mask.width', local),
      height: ev(clip, 'visual.mask.height', local),
      rotation: ev(clip, 'visual.mask.rotation', local),
      feather: ev(clip, 'visual.mask.feather', local)
    },
    ...extraMasksAt(clip, local),
    chromaKey: v.chromaKey.enabled
      ? {
          ...v.chromaKey,
          similarity: clamp(ev(clip, 'visual.chromaKey.similarity', local), 0, 1),
          smoothness: clamp(ev(clip, 'visual.chromaKey.smoothness', local), 0, 1),
          spill: clamp(ev(clip, 'visual.chromaKey.spill', local), 0, 1)
        }
      : v.chromaKey,
    ...(v.lumaKey?.enabled
      ? {
          lumaKey: {
            ...v.lumaKey,
            threshold: clamp(ev(clip, 'visual.lumaKey.threshold', local), 0, 1),
            softness: clamp(ev(clip, 'visual.lumaKey.softness', local), 0, 1)
          }
        }
      : {}),
    ...(v.trackMatte && clip.type !== 'adjustment' ? { trackMatte: { mode: v.trackMatte.mode === 'luma' ? 'luma' : 'alpha', invert: !!v.trackMatte.invert } as TrackMatte } : {}),
    ...((clip.type === 'video' || clip.type === 'image') && v.matte && (Math.abs(v.matte.choke) >= 0.5 || v.matte.feather > 0.05)
      ? { matte: { choke: clamp(Number(v.matte.choke) || 0, -40, 40), feather: clamp(Number(v.matte.feather) || 0, 0, 40) } }
      : {}),
    adjustments: Object.fromEntries(
      Object.keys(v.adjustments).map((k) => [k, ev(clip, `visual.adjustments.${k}`, local) * adjMix + (k === 'blur' ? anim.blur : 0)])
    ) as unknown as ColorAdjustments,
    color: resolveColorGrade(clip, local),
    filter: v.filter && clip.keyframes['visual.filter.intensity']?.length ? { ...v.filter, intensity: clamp(ev(clip, 'visual.filter.intensity', local), 0, 1) } : v.filter,
    lut: v.lut ?? null,
    filterFirst: v.lookOrder === 'filter-first' || undefined,
    effects: v.effects
      .filter((e) => e.enabled)
      .map((e) => ({
        ...e,
        params: Object.fromEntries(Object.keys(e.params).map((k) => [k, ev(clip, `visual.effects.${e.id}.${k}`, local)]))
      })),
    transition,
    time: usToSeconds(local),
    timeRate: active ? active.clock.rate : 1
  }
  const mb = v.motionBlur?.enabled && clip.type !== 'adjustment' ? v.motionBlur : null
  const shutter = mb ? shutterDuration(p.settings.fps, mb.shutter ?? DEFAULT_SHUTTER) : 0
  if (clip.type === 'video') {
    const media = p.media[clip.mediaId]
    layer.mediaId = clip.mediaId
    // Inside a transition the picture may play into the footage beyond the cut (handles; TR-014).
    const srcLocal = active?.clock.source
    layer.sourceTime = srcLocal != null ? sourceTimeAtLocal(clip, srcLocal, media) : sourceTimeAt(clip, clip.start + local, media)
    const stab = stabilizeAt(clip.stabilization, layer.sourceTime, media?.fps)
    if (stab) layer.stabilize = stab
    const derived = clipDerivedVideo(p, clip)
    // Optical flow: the interpolated file already has a frame for every output frame (no blending).
    const flowReady = !!derived?.flowFps
    if (!clip.freezeFrame && (shutter > 0 || (clip.slowMo ?? 'off') !== 'off')) {
      const ahead = shutter > 0 ? videoSourceTimeAt(p, clip, t + shutter) : null
      const mix = frameMix({
        sourceTime: layer.sourceTime,
        sourceAhead: ahead,
        shutter,
        rate: Math.abs(instantSpeed(clip, local) * layer.timeRate),
        slowMo: clip.slowMo === 'blend' || (clip.slowMo === 'flow' && !flowReady),
        frameDur: flowReady ? 1e6 / derived!.flowFps! : 1e6 / (media?.fps && media.fps > 0 ? media.fps : 30),
        mediaMax: media ? Math.max(0, media.duration - 1) : Number.MAX_SAFE_INTEGER
      })
      if (mix) layer.frameMix = mix
    }
    if (derived) {
      // Decode the derived file: shift times onto its axis (clamped to its frames).
      const last = Math.max(0, derived.endUs - derived.startUs - 1)
      const shift = (x: number) => Math.round(clamp(x - derived.startUs, 0, last))
      layer.sourceTime = shift(layer.sourceTime)
      if (layer.frameMix) layer.frameMix = layer.frameMix.map((m) => ({ ...m, time: shift(m.time) }))
      layer.variant = { path: derived.path, offset: derived.startUs, ...(derived.flowFps ? { fps: derived.flowFps } : {}) }
    }
    // MK-012: background removed -> decode the cutout render where it covers the source (it was made from the original).
    const cut = activeCutout(v.cutout)
    if (cut && !derived && layer.sourceTime >= cut.startUs && layer.sourceTime <= cut.endUs) {
      const last = Math.max(0, cut.endUs - cut.startUs - 1)
      const shift = (x: number) => Math.round(clamp(x - cut.startUs, 0, last))
      layer.sourceTime = shift(layer.sourceTime)
      if (layer.frameMix) layer.frameMix = layer.frameMix.map((m) => ({ ...m, time: shift(m.time) }))
      layer.variant = { path: cut.path, offset: cut.startUs }
    }
  } else if (clip.type === 'image') {
    layer.mediaId = clip.mediaId
    const animated = p.media[clip.mediaId]?.animation
    const cut = activeCutout(v.cutout)
    if (cut) layer.variant = { path: cut.path, offset: 0 }
    else if (animated && animated.frames > 1 && animated.duration > 0) layer.imageTime = animatedImageTime(local, animated.duration)
  } else if (clip.type === 'text') {
    layer.text = textPropsAt(clip, local)
    layer.textReveal = anim.reveal
    const ca = textCharAnimAt(clip, local)
    if (ca) layer.textCharAnim = ca
    const wa = wordAnimState(clip.text, local, clip.duration)
    if (wa) layer.wordAnim = wa
    layer.textCanvasWidth = W
  } else if (clip.type === 'shape') {
    layer.shape = clip.shape
  } else if (clip.type === 'compound') {
    const nested = resolveCompound(p, clip, local, layer.timeRate, opts)
    if (nested) layer.nested = nested
  }
  if (shutter > 0) {
    const blur = motionBlurSamples(box, (f) => {
      // Centered on t (like a camera's shutter phase of -½ shutter): the blur trails and leads equally.
      const ts = t + Math.round((f - 0.5) * shutter)
      const act = transitionAt(p, clip, ts)
      return layerGeometry(p, clip, clockAt(clip, ts, act).local, act?.style, src).box
    })
    if (blur) layer.motionBlur = blur
  }
  return layer
}

/**
 * Canvas background of a frame: the bottom-most picture's own canvas background
 * (VisualProps.canvasBackground) if it has one, else the project's. 'none' = black.
 */
export function frameBackground(p: Project, layers: readonly VisualLayer[]): CanvasBackground {
  const base = layers.find((l) => l.type === 'video' || l.type === 'image')
  const own = base ? (p.clips[base.clipId] as VisualClip | undefined)?.visual?.canvasBackground : null
  const checked = (bg: CanvasBackground): CanvasBackground => {
    // A background photo that was removed or never loaded shows black; a malformed pattern too.
    if (bg.type === 'image' && p.media[bg.mediaId]?.kind !== 'image') return { type: 'color', color: '#000000' }
    if (bg.type === 'pattern' && !(/^#[0-9a-f]{6}$/i.test(bg.color) && /^#[0-9a-f]{6}$/i.test(bg.color2))) return { type: 'color', color: '#000000' }
    return bg
  }
  if (!own) return checked(p.settings.background)
  if (own.type === 'pattern' || own.type === 'image') return checked(own)
  if (own.type === 'none') return { type: 'color', color: '#000000' }
  if (own.type === 'transparent') return { type: 'transparent' }
  if (own.type === 'blur') return { type: 'blur', amount: clamp(Number.isFinite(own.amount) ? own.amount : 0.5, 0.05, 1) }
  return own.type === 'color' && /^#[0-9a-f]{6}$/i.test(own.color) ? own : checked(p.settings.background)
}

/** Everything visible at timeline time `t`, bottom-most layer first. */
/** Index of the main track (bottom-most video track that is not an adjustment track), -1 if none. */
function mainVideoTrackIndex(p: Project): number {
  for (let i = p.tracks.length - 1; i >= 0; i--) if (p.tracks[i].kind === 'video' && !p.tracks[i].adjustment) return i
  return -1
}

export function resolveFrame(p: Project, t: Micros, opts: ResolveOptions = {}): ResolvedFrame {
  const layers: VisualLayer[] = []
  // Index transitions by clip for this frame.
  const active = new Map<Id, ActiveTransition>()
  for (const tr of Object.values(p.transitions)) {
    const w = transitionWindow(tr, p)
    if (!w || t < w.start || t >= w.end) continue
    const progress = (t - w.start) / Math.max(1, w.end - w.start)
    for (const role of ['from', 'to'] as const) {
      const id = role === 'from' ? tr.fromClipId : tr.toClipId
      const c = p.clips[id]
      if (!c) continue
      active.set(id, { style: styleForTransition(tr, progress, role), clock: clockFor(p, c as VisualClip, t, role, w) })
    }
  }
  let z = 0
  // Adjustment layers set to "main track only" (FX-004) are composited right
  // above the main track (the bottom-most non-adjustment video track) instead
  // of at their own track, so they grade the main footage and nothing above it.
  const main = mainVideoTrackIndex(p)
  const forMain: VisualClip[] = []
  if (main >= 0) {
    for (const c of Object.values(p.clips)) {
      if (c.type !== 'adjustment' || c.applyTo !== 'main' || !c.enabled || !(c.start <= t && t < clipEnd(c))) continue
      const track = p.tracks.find((x) => x.id === c.trackId)
      if (track && !track.hidden) forMain.push(c)
    }
    forMain.sort((a, b) => a.start - b.start)
  }
  // Bottom track first (tracks[] is top-first).
  for (let ti = p.tracks.length - 1; ti >= 0; ti--) {
    const track = p.tracks[ti]
    if (!isVisualTrackKind(track.kind) || track.hidden) continue
    const onTrack: { clip: VisualClip; tr?: ActiveTransition }[] = []
    for (const c of Object.values(p.clips)) {
      if (c.trackId !== track.id || !c.enabled || c.type === 'audio') continue
      if (c.type === 'adjustment' && c.applyTo === 'main' && main >= 0) continue
      const tr = active.get(c.id)
      const inside = c.start <= t && t < clipEnd(c)
      if (inside || tr) onTrack.push({ clip: c, tr })
    }
    // "from" below "to" during a transition; otherwise by start time.
    onTrack.sort((a, b) => a.clip.start - b.clip.start)
    for (const { clip, tr } of onTrack) layers.push(buildLayer(p, clip, t, z++, opts, tr))
    if (ti === main) for (const clip of forMain) layers.push(buildLayer(p, clip, t, z++, opts))
  }
  applyTrackMattes(layers)
  return { time: t, width: p.settings.width, height: p.settings.height, background: frameBackground(p, layers), layers }
}

/**
 * Track mattes (MK-020): a layer with `trackMatte` takes the next layer above
 * it on another track (not an adjustment layer) as its matte. That layer is
 * moved into `matteLayer` and no longer drawn on its own. Mutates `layers`.
 */
export function applyTrackMattes(layers: VisualLayer[]): void {
  for (let i = 0; i < layers.length; i++) {
    const L = layers[i]
    if (!L.trackMatte || L.type === 'adjustment') continue
    let j = i + 1
    while (j < layers.length && (layers[j].trackId === L.trackId || layers[j].type === 'adjustment')) {
      if (layers[j].type === 'adjustment') j = layers.length
      else j++
    }
    if (j >= layers.length) continue
    const m = layers[j]
    // A matte layer is not itself matted.
    L.matteLayer = { ...m, trackMatte: undefined, matteLayer: undefined }
    layers.splice(j, 1)
  }
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

export interface AudioSegment {
  clipId: Id
  trackId: Id
  mediaId: Id
  /** Timeline placement. */
  start: Micros
  duration: Micros
  sourceIn: Micros
  speed: number
  reverse: boolean
  pitchSemitones: number
  preservePitch: boolean
  /**
   * Total static gain = track × master × normalization. `gainAt` includes it.
   * Players apply track and master on bus nodes (so faders move without
   * rescheduling) and use `clipGainAt` for the per-clip envelope.
   */
  staticGain: number
  trackGain: number
  masterGain: number
  /** Loudness normalization gain (linear, 1 when off). Part of `clipGainAt`. */
  normalizeGain: number
  fadeIn: Micros
  fadeOut: Micros
  /** Auto-ducking envelope (null when the clip isn't ducked or no voice-over plays). */
  duck: DuckEnvelope | null
  /** EQ bands that change the sound (empty = bypass). */
  eq: EqBand[]
  /** Denoise strength 0..1 applied to the decoded source (null = off). */
  denoise: number | null
  /** Voice enhance amount 0..1 applied to the decoded source after denoise (null = off). */
  enhance: number | null
  /** Neural (DeepFilterNet) noise reduction strength 0..1, instead of `denoise` (optional, null = off). */
  neural?: number | null
  /** Voice changer effect baked into the decoded source (AU-023), optional = none. */
  voice?: VoiceEffect | null
  /** Vocal isolation ('vocals') / removal ('music') baked into the decoded source (AU-020), optional = full mix. */
  stem?: 'vocals' | 'music' | null
  clip: AudibleClip
  /**
   * The clip's own timeline start / duration. Differ from `start` / `duration`
   * when a transition crossfade extends the segment into the clip's source
   * handles (AU-006). Keyframes are evaluated against the clip; fades against
   * the (extended) segment. Omitted = same as the segment.
   */
  clipStart?: Micros
  clipDuration?: Micros
  /** Equal-power ramps under video transitions (core/audio/envelope.ts `crossfadeGain`). */
  xfadeIn?: CrossfadeSpan | null
  xfadeOut?: CrossfadeSpan | null
  /**
   * Audio from inside a compound clip, flattened into this timeline: `clip` is
   * the inner clip and start / duration / sourceIn / speed are already mapped
   * to this timeline. Its gain is the inner segment's own gain (in sequence
   * time) × the inner track's volume × the compound clip's envelope.
   */
  nest?: AudioNest
}

export interface AudioNest {
  /** The segment as resolved inside the sequence (sequence time). */
  inner: AudioSegment
  /** Timeline → sequence time: seqT = sourceIn + (t - start) × speed. */
  start: Micros
  sourceIn: Micros
  speed: number
  /** The compound clip's own envelope (volume, keyframes, fades, ducking) in this timeline. */
  outer: AudioSegment
}

/**
 * All audio that should be heard, with mute/solo/disabled applied. Video clips
 * contribute their embedded audio unless detached or the media has no audio.
 */
/** Clips faster than this are silent (preview and export). */
export const MAX_AUDIBLE_SPEED = 10

export function resolveAudio(p: Project, opts: { sequenceChain?: readonly Id[] } = {}): AudioSegment[] {
  const anySolo = p.tracks.some((t) => t.solo)
  const audible = (c: Clip): c is AudibleClip => {
    if (!c.enabled || (c.type !== 'audio' && c.type !== 'video')) return false
    if (c.type === 'video' && (c.audioDetached || c.freezeFrame || !p.media[c.mediaId]?.hasAudio)) return false
    // Above this speed sound is only noise (and costs a lot of decoding): such clips play silent.
    if (c.speed > MAX_AUDIBLE_SPEED) return false
    return !c.audio.muted
  }
  // Voice spans drive auto-ducking: clips on voice-over tracks, and clips
  // marked as speech (only where speech was detected, once analysed).
  const voiceSpans: [number, number][] = []
  for (const track of p.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue
    for (const c of Object.values(p.clips)) {
      if (c.trackId !== track.id || !audible(c) || !(track.voiceover || c.audio.speech)) continue
      const spans = c.audio.speech ? clipSpeechSpans(c, p.media[c.mediaId]) : null
      if (spans) voiceSpans.push(...spans)
      else voiceSpans.push([c.start, c.start + c.duration])
    }
  }
  const duckEnv = createDuckEnvelope(voiceSpans, sanitizeDucking(p.settings.ducking ?? DEFAULT_DUCKING))
  const out: AudioSegment[] = []
  for (const track of p.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue
    for (const c of Object.values(p.clips)) {
      if (c.trackId !== track.id || !audible(c)) continue
      const normalize = normalizeGain(c.audio.normalizeLufs, findLoudness(p.media[c.mediaId], c))
      out.push({
        clipId: c.id,
        trackId: track.id,
        mediaId: c.mediaId,
        start: c.start,
        duration: c.duration,
        sourceIn: c.sourceIn,
        speed: c.speed,
        reverse: c.reverse,
        pitchSemitones: c.audio.pitchSemitones,
        preservePitch: c.audio.preservePitch,
        staticGain: track.volume * p.settings.masterVolume * normalize,
        trackGain: track.volume,
        masterGain: p.settings.masterVolume,
        normalizeGain: normalize,
        fadeIn: c.audio.fadeIn,
        fadeOut: c.audio.fadeOut,
        duck: c.audio.duckUnderVoice && !track.voiceover && !c.audio.speech ? clipDuckEnvelope(duckEnv, c.audio.duckDb) : null,
        eq: activeBands(c.audio.eq ?? []),
        denoise: c.audio.denoise?.enabled && !c.audio.denoise.ai ? clamp(c.audio.denoise.strength, 0, 1) : null,
        ...(c.audio.denoise?.enabled && c.audio.denoise.ai ? { neural: clamp(c.audio.denoise.strength, 0, 1) } : {}),
        enhance: c.audio.voiceEnhance?.enabled ? clamp(c.audio.voiceEnhance.amount, 0, 1) : null,
        voice: normalizeVoiceEffect(c.audio.voiceEffect),
        ...(c.audio.stem === 'vocals' || c.audio.stem === 'music' ? { stem: c.audio.stem } : {}),
        clip: c,
        clipStart: c.start,
        clipDuration: c.duration
      })
    }
  }
  applyTransitionCrossfades(p, out)
  // Compound clips: their sequence's audio, mapped into this timeline under the clip's envelope.
  const chain = opts.sequenceChain ?? (p.openSequences ?? []).map((f) => f.sequenceId)
  for (const track of p.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue
    for (const c of Object.values(p.clips)) {
      if (c.trackId !== track.id || c.type !== 'compound' || !c.enabled || c.audio.muted || !(c.speed > 0) || c.speed > MAX_AUDIBLE_SPEED) continue
      if (chain.length >= MAX_RESOLVE_DEPTH || chain.includes(c.sequenceId)) continue
      const view = nestedView(p, c.sequenceId, true)
      if (!view || view === p) continue
      const outer: AudioSegment = {
        clipId: c.id,
        trackId: track.id,
        mediaId: '',
        start: c.start,
        duration: c.duration,
        sourceIn: c.sourceIn,
        speed: c.speed,
        reverse: false,
        pitchSemitones: 0,
        preservePitch: true,
        staticGain: 1,
        trackGain: 1,
        masterGain: 1,
        normalizeGain: 1,
        fadeIn: c.audio.fadeIn,
        fadeOut: c.audio.fadeOut,
        duck: c.audio.duckUnderVoice && !track.voiceover ? clipDuckEnvelope(duckEnv, c.audio.duckDb) : null,
        eq: [],
        denoise: null,
        enhance: null,
        clip: c as unknown as AudibleClip
      }
      const a = c.sourceIn
      const b = c.sourceIn + c.duration * c.speed
      for (const s of resolveAudio(view, { sequenceChain: [...chain, c.sequenceId] })) {
        const s0 = Math.max(s.start, a)
        const s1 = Math.min(s.start + s.duration, b)
        if (s1 <= s0) continue
        const head = s0 - s.start
        const tail = s.start + s.duration - s1
        const sourceIn = s.reverse ? s.sourceIn + tail * s.speed : s.sourceIn + head * s.speed
        const start = c.start + (s0 - a) / c.speed
        out.push({
          ...s,
          clipId: `${c.id}/${s.clipId}`,
          trackId: track.id,
          start,
          duration: (s1 - s0) / c.speed,
          sourceIn,
          speed: s.speed * c.speed,
          staticGain: track.volume * p.settings.masterVolume * s.staticGain,
          trackGain: track.volume,
          masterGain: p.settings.masterVolume,
          duck: null,
          xfadeIn: null,
          xfadeOut: null,
          clipStart: c.start + ((s.clipStart ?? s.start) - a) / c.speed,
          clipDuration: (s.clipDuration ?? s.duration) / c.speed,
          nest: { inner: s, start: c.start, sourceIn: a, speed: c.speed, outer }
        })
      }
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Clips farther apart than this (µs) at a transition are not crossfaded. */
const XFADE_ADJACENT_TOLERANCE = 1000

/**
 * Timeline µs of unused source after (`after`) or before a clip, usable to
 * extend its audio. Clips without timed media (images, text...) aren't limited.
 */
function sourceHandle(p: Project, clip: Clip, after: boolean): Micros {
  if (clip.type !== 'video' && clip.type !== 'audio') return Infinity
  if (clip.reverse || clip.speed <= 0 || clip.speedCurve || (clip.type === 'video' && clip.freezeFrame)) return 0
  if (!after) return Math.max(0, Math.floor(clip.sourceIn / clip.speed))
  const total = p.media[clip.mediaId]?.duration ?? 0
  return Math.max(0, Math.floor((total - (clip.sourceIn + clip.duration * clip.speed)) / clip.speed))
}

/**
 * Audio crossfades under video transitions (AU-006). The pictures blend over
 * the transition window centred on the cut; the sound should too. The
 * outgoing clip is extended past the cut and the incoming one starts before
 * it, using unused source media ("handles") on each side, limited to the
 * window, and both ramp with equal-power curves over the shared span. With no
 * handle on either side the clips fade out to / in from the cut instead.
 */
function applyTransitionCrossfades(p: Project, segs: AudioSegment[]): void {
  const transitions = Object.values(p.transitions ?? {})
  if (!transitions.length) return
  const byClip = new Map(segs.map((s) => [s.clipId, s]))
  for (const tr of transitions) {
    const w = transitionWindow(tr, p)
    const fromClip = p.clips[tr.fromClipId]
    const toClip = p.clips[tr.toClipId]
    if (!w || !fromClip || !toClip || w.end <= w.start) continue
    if (Math.abs(clipEnd(fromClip) - w.cut) > XFADE_ADJACENT_TOLERANCE) continue
    const a = byClip.get(tr.fromClipId)
    const b = byClip.get(tr.toClipId)
    if (!a && !b) continue
    // Already extended by another transition on the same edge (shouldn't happen): leave it.
    if ((a && a.xfadeOut) || (b && b.xfadeIn)) continue
    // Spans come from both clips (audible or not), so muting one side doesn't move the other's ramp.
    const R = Math.min(w.end - w.cut, sourceHandle(p, fromClip, true))
    const L = Math.min(w.cut - w.start, sourceHandle(p, toClip, false))
    if (L + R > 0) {
      const span = { start: w.cut - L, end: w.cut + R }
      if (a) {
        a.duration += R
        a.xfadeOut = span
      }
      if (b) {
        b.start -= L
        b.sourceIn = Math.max(0, b.sourceIn - Math.round(L * b.speed))
        b.duration += L
        b.xfadeIn = span
      }
    } else {
      if (a) a.xfadeOut = { start: w.start, end: w.cut }
      if (b) b.xfadeIn = { start: w.cut, end: w.end }
    }
  }
}

/**
 * Per-clip gain at timeline time `t`: volume (+ keyframes) × fades ×
 * transition crossfades × normalization × auto-ducking. Excludes track and
 * master gain.
 */
export function clipGainAt(seg: AudioSegment, t: Micros): number {
  const local = t - seg.start
  if (local < 0 || local >= seg.duration) return 0
  if (seg.nest) {
    const n = seg.nest
    const inner = n.inner
    const tau = clamp(n.sourceIn + (t - n.start) * n.speed, inner.start, inner.start + inner.duration - 1)
    return clipGainAt(inner, tau) * inner.trackGain * clipGainAt(n.outer, t)
  }
  const clipDur = seg.clipDuration ?? seg.duration
  const clipLocal = clamp(t - (seg.clipStart ?? seg.start), 0, Math.max(0, clipDur - 1))
  let g = (evaluateProperty(seg.clip, 'audio.volume', clipLocal) ?? 1) * seg.normalizeGain
  g *= fadeGain(local, seg.duration, seg.fadeIn, seg.fadeOut)
  if (seg.xfadeIn || seg.xfadeOut) g *= crossfadeGain(seg, t)
  if (seg.duck) g *= duckGain(seg.duck, t)
  return Math.max(0, g)
}

/** Total linear gain of a segment at timeline time `t` (clip envelope × track × master). */
export function gainAt(seg: AudioSegment, t: Micros): number {
  return clipGainAt(seg, t) * seg.trackGain * seg.masterGain
}

/** A clip's cutout when it is switched on and its file is known (MK-012). */
function activeCutout(c: ClipCutout | null | undefined): (ClipCutout & { path: string }) | null {
  return c && c.enabled && typeof c.path === 'string' && c.path ? (c as ClipCutout & { path: string }) : null
}
