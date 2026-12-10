/**
 * The compositor: draws a ResolvedFrame into a 2D canvas.
 *
 * SHARED BY PREVIEW AND EXPORT. Given the same ResolvedFrame and the same
 * source pixels, it produces the same image; the only difference between
 * preview and export is which FrameSources supplies the video frames (live
 * synced <video> elements vs. exact seeks) and the output scale.
 *
 * Pipeline per layer (bottom to top):
 *   source -> [LayerProcessor (WebGL2): crop, chroma key, adjustments, rounded
 *   corners, filter/effects, then mask (after the effects, so a masked blur or
 *   pixelate covers the whole masked area)] -> Canvas2D: transition reveal/blur, transform (translate,
 *   rotate, flip), opacity, blend mode, shadow, background fill, border, tint.
 *   Stabilized video moves (shift, rotate, zoom) inside its box, clipped to it.
 * Text and shapes are drawn with Canvas2D by the text module's functions.
 * Shader transitions draw both clips into canvas-sized buffers and blend them
 * per pixel (transitionBlender.ts: WebGL2, or the CPU kernels when the layer
 * pass runs on the CPU), then draw the result in their place.
 */
import { gradeUniforms } from '@core/effects/colorGrade'
import { PIXEL_BLENDS, blendPixelOver } from '@core/effects/blendModes'
import { backgroundImageLayer, type ResolvedFrame, type VisualLayer } from '@core/composition/resolve'
import { paintPattern } from '@core/composition/canvasBackground'
import { paintPhotoFrame, photoFrameInsets } from '@core/composition/photoFrame'
import type { BlendMode, Shadow } from '@core/model/types'
import { LayerProcessor, needsProcessing, type PixelProcessor, type ProcessParams } from './layerProcessor'
import { CpuProcessor } from './cpuProcessor'
import { drawShapeLayer, drawTextLayer } from './drawText'
import { lookOverflow } from '@core/text/textLook'
import { pixelEffects, type Look } from '@core/effects/look'
import { getLut } from '../../effects/lutStore'
import { Scratch } from './temporalDraw'
import { getTransitionBlender, transitionBlendStats } from './transitionBlender'
import { isShaderTransition } from '@core/effects/shaderTransitions'
import { knotAt, type RowWarp } from '@core/stabilize/rollingShutter'

/** Blur of a layer (Adjust > Blur + blur transitions) as a Gaussian sigma in frame px (frame height H). */
export function layerBlurSigma(L: VisualLayer, H: number): number {
  return (L.transition?.blur ?? 0) * H + (L.adjustments.blur ?? 0) * 0.02 * H
}

/**
 * The layer's filter + pixel effects (+ transition effects) at its current
 * time. For media layers `withBlur` appends the layer blur as a Gaussian pass
 * (edges stay filled, unlike a canvas blur filter that fades them out).
 */
export function layerLook(L: VisualLayer, withBlur = false, H = 0): Look | null {
  const lut = L.filter && L.filter.intensity > 0 ? getLut(L.filter.presetId) : null
  const preLut = L.lut && L.lut.intensity > 0 ? getLut(L.lut.presetId) : null
  const fx = L.transition?.effects.length ? [...L.effects, ...L.transition.effects] : L.effects
  const effects = fx.length ? pixelEffects(fx) : []
  if (withBlur) {
    const sigma = layerBlurSigma(L, H)
    // Sigma as a fraction of the layer's height (the kernels work in layer units).
    if (sigma > 0.1 && Math.abs(L.box.height) > 0) effects.push({ type: 'gaussian-blur', P: [sigma / Math.abs(L.box.height)] })
  }
  // Adjust > Grain (CO-005): the film-grain kernel after the other effects.
  const grain = L.adjustments.grain ?? 0
  if (grain > 1e-3) effects.push({ type: 'film-grain', P: [Math.min(1, grain), 1.5] })
  // Cutout edge refinement first, so effects (outline, aura…) follow the refined edge.
  if (L.matte && Math.abs(L.box.height) > 0) effects.unshift({ type: 'matte-refine', P: [L.matte.choke / Math.abs(L.box.height), L.matte.feather / Math.abs(L.box.height)] })
  // Adjust > Clarity (CO-004): a multi-pass step of the Adjust stage, before the LUTs.
  const clarity = L.adjustments.clarity ?? 0
  const pre = Math.abs(clarity) > 1e-4 ? [{ type: 'clarity' as const, P: [Math.max(-1, Math.min(1, clarity))] }] : undefined
  if (!lut && !preLut && !effects.length && !pre) return null
  return { preLut, preLutMix: L.lut?.intensity ?? 0, lut, lutMix: L.filter?.intensity ?? 0, effects, time: L.time, pre, lutsFirst: L.filterFirst || undefined }
}

/** The layer's colour grade uniforms, with Adjust > Skin tone protection (CO-022) applied to the HSL step. */
function layerGrade(L: VisualLayer) {
  const g = gradeUniforms(L.color)
  const sp = L.adjustments.skinProtect ?? 0
  if (g && sp > 0) g.skinProtect = Math.min(1, sp)
  return g
}

/** Media layers blur in the pixel pass; text and shapes (and no-processor renders) use a canvas filter. */
function blursInPixelPass(L: VisualLayer, o: RenderOptions): boolean {
  return (L.type === 'video' || L.type === 'image' || L.type === 'compound') && !!o.processor
}

export const BLEND_OPS: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color-dodge': 'color-dodge',
  'color-burn': 'color-burn',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  add: 'lighter',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
  // Two-input modes Canvas2D lacks: drawn by drawPixelBlendLayer (source-over is only the fallback).
  'linear-burn': 'source-over',
  subtract: 'source-over',
  divide: 'source-over'
}

/** Pixels for a media layer. */
export interface LayerSource {
  image: CanvasImageSource & TexImageSource
  /** Natural (decoded) size in px. */
  width: number
  height: number
  /** True for still images (lets the GPU pass skip re-uploading). */
  isStatic: boolean
}

/** Supplies decoded pixels for media layers (images and video frames). */
export interface FrameSources {
  get(layer: VisualLayer): LayerSource | null
}

export interface RenderOptions {
  /** Output px per canvas px (preview: fit scale × DPR × quality; export: 1). */
  scale: number
  sources: FrameSources
  /** Per-layer pixel pass (GPU, or the CPU fallback). Null skips chroma key / masks / adjustments. */
  processor: PixelProcessor | null
  /** Draw placeholders for missing frames (preview) instead of nothing (export). */
  placeholders?: boolean
  /** Leave the canvas transparent instead of drawing the project background (direct-export overlays). */
  transparent?: boolean
}

let gpu: LayerProcessor | null = null
let gpuRetryAt = 0
let cpu: CpuProcessor | undefined

/** One processor per window: WebGL2 when available, else the CPU fallback (or forced with `prefer: 'cpu'`). */
export function getSharedProcessor(prefer: 'auto' | 'cpu' = 'auto'): PixelProcessor {
  if (prefer === 'auto') {
    if (gpu?.lost) gpu = null
    // The GPU process may not be ready at startup (or the context was lost): retry occasionally.
    if (!gpu && performance.now() >= gpuRetryAt) {
      gpu = LayerProcessor.create()
      if (!gpu) gpuRetryAt = performance.now() + 2000
    }
    if (gpu) return gpu
  }
  return (cpu ??= new CpuProcessor())
}

/** GPU effect chain precision + shader errors, for the debug hook. */
export function effectDiagnostics(): { effectPrecision: string; effectErrors: Record<string, string> } {
  if (!gpu) return { effectPrecision: 'cpu-float', effectErrors: {} }
  const i = gpu.effectInfo
  return { effectPrecision: i.precision, effectErrors: i.errors }
}

function shadowColor(s: Shadow): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(s.color.trim())
  if (!m) return s.color
  const n = parseInt(m[1], 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${s.opacity})`
}

function roundedRectPath(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath()
  if (r > 0) c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)))
  else c.rect(x, y, w, h)
}

function applyShadow(c: CanvasRenderingContext2D, s: Shadow, H: number, scale: number) {
  if (!s.enabled) return
  // Shadow parameters are in device px and ignore the current transform, so
  // the shadow falls the same way regardless of rotation/flip.
  c.shadowColor = shadowColor(s)
  c.shadowBlur = s.blur * H * scale
  c.shadowOffsetX = s.offsetX * H * scale
  c.shadowOffsetY = s.offsetY * H * scale
}

function clearShadow(c: CanvasRenderingContext2D) {
  c.shadowColor = 'transparent'
  c.shadowBlur = 0
  c.shadowOffsetX = 0
  c.shadowOffsetY = 0
}

function drawMediaLayer(c: CanvasRenderingContext2D, L: VisualLayer, H: number, o: RenderOptions, shadowPending: boolean) {
  const w = L.box.width
  const h = L.box.height
  const x = -w / 2
  const y = -h / 2
  const src = o.sources.get(L)
  if (!src) {
    if (o.placeholders) {
      c.fillStyle = L.type === 'video' ? '#1c2a3a' : '#2a2d33'
      c.fillRect(x, y, w, h)
    }
    return
  }
  const radius = L.cornerRadius * Math.min(w, h)
  const st = L.stabilize
  if (st) {
    // Stabilized: the picture moves inside its (fixed) box, clipped to it.
    if (shadowPending) {
      c.fillStyle = '#000'
      roundedRectPath(c, x, y, w, h, radius)
      c.fill()
      clearShadow(c)
      shadowPending = false
    }
    roundedRectPath(c, x, y, w, h, radius)
    c.clip()
    const fw = Math.max(0.001, 1 - L.crop.left - L.crop.right)
    const fh = Math.max(0.001, 1 - L.crop.top - L.crop.bottom)
    // out = scale · R(rotation) · (picture + shift), about the box centre.
    c.rotate((st.rotation * Math.PI) / 180)
    c.scale(st.scale, st.scale)
    c.translate((st.x * w) / fw, (st.y * h) / fh)
  }
  const params: ProcessParams = {
    crop: L.crop,
    chromaKey: L.chromaKey,
    adjustments: L.adjustments,
    mask: L.mask,
    masks: L.masks,
    lumaKey: L.lumaKey,
    radiusPx: radius * o.scale,
    look: layerLook(L, blursInPixelPass(L, o), H),
    grade: layerGrade(L)
  }
  if (o.processor && needsProcessing(params)) {
    // Process at on-screen resolution (box size in device px).
    const outW = Math.abs(w * o.scale)
    const outH = Math.abs(h * o.scale)
    const r = o.processor.process(src.image, src.width, src.height, outW, outH, params, src.isStatic)
    if (st?.rows) drawRowWarped(c, r.canvas, r.sx, r.sy, r.sw, r.sh, x, y, w, h, st.rows, L.crop.top, cropH(L), cropW(L))
    else c.drawImage(r.canvas, r.sx, r.sy, r.sw, r.sh, x, y, w, h)
    return
  }
  const sx = L.crop.left * src.width
  const sy = L.crop.top * src.height
  const sw = Math.max(1, src.width * (1 - L.crop.left - L.crop.right))
  const sh = Math.max(1, src.height * (1 - L.crop.top - L.crop.bottom))
  if (radius > 0) {
    // No GPU: clip instead (the shadow is then drawn from the box below).
    if (shadowPending) {
      c.fillStyle = '#000'
      roundedRectPath(c, x, y, w, h, radius)
      c.fill()
      clearShadow(c)
    }
    roundedRectPath(c, x, y, w, h, radius)
    c.clip()
  }
  if (st?.rows) drawRowWarped(c, src.image, sx, sy, sw, sh, x, y, w, h, st.rows, L.crop.top, cropH(L), cropW(L))
  else c.drawImage(src.image, sx, sy, sw, sh, x, y, w, h)
}

const cropW = (L: VisualLayer) => Math.max(0.001, 1 - L.crop.left - L.crop.right)
const cropH = (L: VisualLayer) => Math.max(0.001, 1 - L.crop.top - L.crop.bottom)

/** Horizontal strips the rolling-shutter warp is drawn in (each an exact affine piece, edges meet). */
const ROW_STRIPS = 16

/**
 * Draw the source rect into the box (x, y, w, h) with rolling-shutter
 * correction: each source row moves by the layer's row warp (core/stabilize/
 * rollingShutter.ts). Drawn as strips whose shift varies linearly from top to
 * bottom (a shear), so neighbouring strips meet exactly; each strip reaches
 * one source px into the next to hide anti-aliased seams. `rowTop`/`rowSpan`
 * map the source rect's rows to rows of the full (uncropped) source.
 */
function drawRowWarped(
  c: CanvasRenderingContext2D,
  image: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  x: number,
  y: number,
  w: number,
  h: number,
  rows: RowWarp,
  rowTop: number,
  rowSpan: number,
  colSpan: number
) {
  const kx = w / colSpan
  const ky = h / rowSpan
  const shiftAt = (v: number) => {
    const yn = rowTop + rowSpan * v
    return [knotAt(rows.x, yn) * kx, knotAt(rows.y, yn) * ky, knotAt(rows.a, yn)]
  }
  let a = shiftAt(0)
  for (let k = 0; k < ROW_STRIPS; k++) {
    const v0 = k / ROW_STRIPS
    const v1 = (k + 1) / ROW_STRIPS
    const b = shiftAt(v1)
    const Ya = y + h * v0
    const Yb = y + h * v1
    const shx = (b[0] - a[0]) / (Yb - Ya)
    const shy = (b[1] - a[1]) / (Yb - Ya)
    const srcTop = sy + sh * v0
    const srcH = sh * (v1 - v0)
    const over = k < ROW_STRIPS - 1 ? Math.min(1, sh - (srcTop + srcH - sy)) : 0
    c.save()
    c.rotate((a[2] + b[2]) / 2)
    c.transform(1, 0, shx, 1 + shy, a[0] - shx * Ya, a[1] - shy * Ya)
    c.drawImage(image, sx, srcTop, sw, srcH + over, x, Ya, w, (Yb - Ya) * (1 + over / srcH))
    c.restore()
    a = b
  }
}

/** Canvas-space path of a shaped transition reveal (iris, clock, diagonal, blinds) at progress p. */
export function shapeRevealPath(c: CanvasRenderingContext2D, kind: 'circle' | 'clock' | 'diagonal' | 'blinds', p: number, W: number, H: number) {
  c.beginPath()
  const cx = W / 2
  const cy = H / 2
  const diag = Math.hypot(W, H) / 2
  switch (kind) {
    case 'circle':
      c.arc(cx, cy, Math.max(0.01, p * diag), 0, Math.PI * 2)
      break
    case 'clock': {
      if (p >= 1) {
        c.rect(0, 0, W, H)
        break
      }
      c.moveTo(cx, cy)
      c.arc(cx, cy, diag * 1.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.0001, p))
      c.closePath()
      break
    }
    case 'diagonal': {
      // Half-plane x/W + y/H <= 2p, sweeping from the top-left corner (big triangle, clipped by the canvas).
      const k = 2 * p
      c.moveTo(-W, -H)
      c.lineTo((k + 1) * W, -H)
      c.lineTo(-W, (k + 1) * H)
      c.closePath()
      break
    }
    case 'blinds': {
      const n = 10
      const bh = H / n
      for (let i = 0; i < n; i++) c.rect(0, i * bh, W, bh * Math.min(1, p))
      break
    }
  }
}

function drawLayer(c: CanvasRenderingContext2D, L: VisualLayer, frame: ResolvedFrame, o: RenderOptions) {
  const H = frame.height
  const { box } = L
  if (box.width === 0 || box.height === 0 || L.opacity <= 0) return
  const w = box.width
  const h = box.height
  const radius = L.cornerRadius * Math.min(w, h)
  const tr = L.transition
  c.save()
  if (tr && (tr.reveal.left > 0 || tr.reveal.top > 0 || tr.reveal.right < 1 || tr.reveal.bottom < 1)) {
    c.beginPath()
    c.rect(tr.reveal.left * frame.width, tr.reveal.top * H, (tr.reveal.right - tr.reveal.left) * frame.width, (tr.reveal.bottom - tr.reveal.top) * H)
    c.clip()
  }
  if (tr?.shape) {
    shapeRevealPath(c, tr.shape.kind, tr.shape.progress, frame.width, H)
    c.clip()
  }
  const blurPx = blursInPixelPass(L, o) ? 0 : layerBlurSigma(L, H) * o.scale
  if (blurPx > 0.1) c.filter = `blur(${blurPx.toFixed(2)}px)`
  c.globalAlpha = L.opacity
  c.globalCompositeOperation = BLEND_OPS[L.blendMode] ?? 'source-over'
  c.translate(box.cx, box.cy)
  c.rotate((box.rotation * Math.PI) / 180)
  c.scale(box.flipH ? -1 : 1, box.flipV ? -1 : 1)
  const x = -w / 2
  const y = -h / 2

  if (L.type === 'text') {
    drawTextLayer(c, L, H)
  } else if (L.type === 'shape') {
    applyShadow(c, L.shadow, H, o.scale)
    drawShapeLayer(c, L, H)
  } else {
    applyShadow(c, L.shadow, H, o.scale)
    let shadowPending = L.shadow.enabled
    if (L.photoFrame) {
      // Decorative frame (PH-018) behind the picture; it takes the layer's shadow.
      paintPhotoFrame(c, L.photoFrame, w, h)
      clearShadow(c)
      shadowPending = false
    }
    if (L.backgroundColor) {
      c.fillStyle = L.backgroundColor
      roundedRectPath(c, x, y, w, h, radius)
      c.fill()
      clearShadow(c)
      shadowPending = false
    }
    drawMediaLayer(c, L, H, o, shadowPending)
  }
  c.restore()

  if (L.border.enabled && L.border.width > 0 && L.type !== 'text') {
    c.save()
    c.globalAlpha = L.opacity
    c.translate(box.cx, box.cy)
    c.rotate((box.rotation * Math.PI) / 180)
    c.lineWidth = L.border.width * H
    c.strokeStyle = L.border.color
    roundedRectPath(c, x, y, w, h, radius)
    c.stroke()
    c.restore()
  }
  if (tr?.tintColor && tr.tintAmount > 0) {
    c.save()
    c.globalAlpha = Math.min(1, tr.tintAmount)
    c.fillStyle = tr.tintColor
    c.fillRect(0, 0, frame.width, H)
    c.restore()
  }
}

const blurScratch = new Scratch()

/** Device-px rectangle a layer can paint into (its box plus room for shadow, border, blur, text overhang). */
function layerBounds(L: VisualLayer, frame: ResolvedFrame, scale: number): { x0: number; y0: number; x1: number; y1: number } {
  const H = frame.height
  if (L.transition?.tintColor && L.transition.tintAmount > 0) return { x0: 0, y0: 0, x1: frame.width * scale, y1: H * scale }
  const b = L.box
  const r = (b.rotation * Math.PI) / 180
  const hw = Math.abs(b.width) / 2
  const hh = Math.abs(b.height) / 2
  const ex = Math.abs(hw * Math.cos(r)) + Math.abs(hh * Math.sin(r))
  const ey = Math.abs(hw * Math.sin(r)) + Math.abs(hh * Math.cos(r))
  let pad = 0.03 * H + (L.border.enabled ? L.border.width * H : 0)
  if (L.photoFrame) {
    const i = photoFrameInsets(L.photoFrame.style)
    pad += Math.max(i.left, i.top, i.right, i.bottom) * Math.min(hw, hh) * 2
  }
  if (L.shadow.enabled) pad += (L.shadow.blur * 2.5 + Math.max(Math.abs(L.shadow.offsetX), Math.abs(L.shadow.offsetY))) * H
  pad += ((L.transition?.blur ?? 0) * H + (L.adjustments.blur ?? 0) * 0.02 * H) * 3
  if (L.text) {
    // Outlines, glow and bubbles reach past the measured text box.
    const o = lookOverflow(L.text, L.text.fontSize * H, Math.abs(b.width), Math.abs(b.height))
    pad += Math.max(o.x, o.y)
  }
  return { x0: (b.cx - ex - pad) * scale, y0: (b.cy - ey - pad) * scale, x1: (b.cx + ex + pad) * scale, y1: (b.cy + ey + pad) * scale }
}

/**
 * Motion blur: draw the layer once (as at time t) into a scratch canvas, then
 * average that over the shutter samples, each moved by its relative transform,
 * and composite the result with the layer's opacity and blend mode.
 */
function drawMotionBlurredLayer(c: CanvasRenderingContext2D, L: VisualLayer, frame: ResolvedFrame, o: RenderOptions) {
  const mb = L.motionBlur!
  if (L.box.width === 0 || L.box.height === 0 || L.opacity <= 0) return
  const W = c.canvas.width
  const H = c.canvas.height
  const s = o.scale
  const b = layerBounds(L, frame, s)
  const x0 = Math.max(0, Math.floor(b.x0))
  const y0 = Math.max(0, Math.floor(b.y0))
  const x1 = Math.min(W, Math.ceil(b.x1))
  const y1 = Math.min(H, Math.ceil(b.y1))
  if (x1 <= x0 || y1 <= y0) return
  // 1. The layer alone, fully opaque, normal blend.
  const lay = blurScratch.get('layer', W, H, false) as unknown as CanvasRenderingContext2D
  lay.clearRect(0, 0, W, H)
  lay.setTransform(s, 0, 0, s, 0, 0)
  drawLayer(lay, { ...L, opacity: 1, blendMode: 'normal', motionBlur: undefined }, frame, o)
  // 2. Average of the moved copies (float16, exact integer weights).
  const acc = blurScratch.get('acc', W, H, true)
  acc.clearRect(0, 0, W, H)
  acc.globalCompositeOperation = 'lighter'
  let ux0 = W
  let uy0 = H
  let ux1 = 0
  let uy1 = 0
  mb.matrices.forEach((m, j) => {
    const w = mb.weights[j]
    if (!w) return
    acc.setTransform(m[0], m[1], m[2], m[3], m[4] * s, m[5] * s)
    acc.globalAlpha = w / 255
    acc.drawImage(lay.canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0)
    for (const [px, py] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
      const qx = m[0] * px + m[2] * py + m[4] * s
      const qy = m[1] * px + m[3] * py + m[5] * s
      ux0 = Math.min(ux0, qx)
      uy0 = Math.min(uy0, qy)
      ux1 = Math.max(ux1, qx)
      uy1 = Math.max(uy1, qy)
    }
  })
  ux0 = Math.max(0, Math.floor(ux0))
  uy0 = Math.max(0, Math.floor(uy0))
  ux1 = Math.min(W, Math.ceil(ux1))
  uy1 = Math.min(H, Math.ceil(uy1))
  if (ux1 <= ux0 || uy1 <= uy0) return
  // 3. Composite like an ordinary layer.
  c.save()
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalAlpha = L.opacity
  c.globalCompositeOperation = BLEND_OPS[L.blendMode] ?? 'source-over'
  c.filter = 'none'
  c.drawImage(acc.canvas, ux0, uy0, ux1 - ux0, uy1 - uy0, ux0, uy0, ux1 - ux0, uy1 - uy0)
  c.restore()
}

const matteScratch = new Scratch()

/** A layer drawn on its own (normal blend, full opacity) into a canvas-sized scratch buffer. */
function layerAlone(key: string, L: VisualLayer, frame: ResolvedFrame, o: RenderOptions, W: number, H: number): CanvasRenderingContext2D {
  const g = matteScratch.get(key, W, H, false) as unknown as CanvasRenderingContext2D
  g.clearRect(0, 0, W, H)
  g.setTransform(o.scale, 0, 0, o.scale, 0, 0)
  const solo: VisualLayer = { ...L, opacity: 1, blendMode: 'normal', matteLayer: undefined, trackMatte: undefined }
  if (solo.motionBlur) drawMotionBlurredLayer(g, solo, frame, o)
  else drawLayer(g, solo, frame, o)
  return g
}

/**
 * Track matte (MK-020): the layer drawn alone, kept only where the matte layer
 * (drawn alone with its own opacity) is opaque (alpha) or bright (luma),
 * inverted on request; then composited with the layer's opacity and blend.
 */
function drawMattedLayer(c: CanvasRenderingContext2D, L: VisualLayer, frame: ResolvedFrame, o: RenderOptions) {
  if (L.box.width === 0 || L.box.height === 0 || L.opacity <= 0) return
  const W = c.canvas.width
  const H = c.canvas.height
  const tm = L.trackMatte!
  const lay = layerAlone('matte-layer', L, frame, o, W, H)
  const m = L.matteLayer
  lay.setTransform(1, 0, 0, 1, 0, 0)
  if (m) {
    const mat = matteScratch.get('matte-src', W, H, false) as unknown as CanvasRenderingContext2D
    mat.clearRect(0, 0, W, H)
    mat.setTransform(o.scale, 0, 0, o.scale, 0, 0)
    const mm: VisualLayer = { ...m, blendMode: 'normal' }
    if (mm.motionBlur) drawMotionBlurredLayer(mat, mm, frame, o)
    else drawLayer(mat, mm, frame, o)
    mat.setTransform(1, 0, 0, 1, 0, 0)
    if (tm.mode === 'luma') {
      // Matte value = luma × alpha of the matte layer, carried in alpha.
      const img = mat.getImageData(0, 0, W, H)
      const d = img.data
      for (let i = 0; i < d.length; i += 4) {
        const v = ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) * d[i + 3]) / 255
        d[i] = d[i + 1] = d[i + 2] = 255
        d[i + 3] = Math.round(v)
      }
      mat.putImageData(img, 0, 0)
    }
    lay.globalCompositeOperation = tm.invert ? 'destination-out' : 'destination-in'
    lay.drawImage(mat.canvas, 0, 0)
  } else if (!tm.invert) {
    // No matte layer above at this time: nothing shows (an inverted matte shows everything).
    return
  }
  c.save()
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalAlpha = L.opacity
  c.globalCompositeOperation = BLEND_OPS[L.blendMode] ?? 'source-over'
  c.filter = 'none'
  if (PIXEL_BLENDS.has(L.blendMode)) pixelBlendOnto(c, lay, L.opacity, L.blendMode, 0, 0, W, H)
  else c.drawImage(lay.canvas, 0, 0)
  c.restore()
}

/**
 * Composite straight-alpha source pixels onto the backdrop in `c` with a pixel
 * blend mode (W3C separable blending + source-over), over the device-px rect.
 */
function pixelBlendOnto(c: CanvasRenderingContext2D, src: CanvasRenderingContext2D, opacity: number, mode: BlendMode, x0: number, y0: number, x1: number, y1: number) {
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0 || h <= 0) return
  const s = src.getImageData(x0, y0, w, h).data
  const back = c.getImageData(x0, y0, w, h)
  blendPixelOver(back.data, s, opacity, mode)
  c.putImageData(back, x0, y0)
}

/** A layer with a pixel blend mode (linear burn, subtract, divide): drawn alone, then blended per pixel. */
function drawPixelBlendLayer(c: CanvasRenderingContext2D, L: VisualLayer, frame: ResolvedFrame, o: RenderOptions) {
  if (L.box.width === 0 || L.box.height === 0 || L.opacity <= 0) return
  const W = c.canvas.width
  const H = c.canvas.height
  const b = L.motionBlur || L.transition ? { x0: 0, y0: 0, x1: W, y1: H } : layerBounds(L, frame, o.scale)
  const x0 = Math.max(0, Math.floor(b.x0))
  const y0 = Math.max(0, Math.floor(b.y0))
  const x1 = Math.min(W, Math.ceil(b.x1))
  const y1 = Math.min(H, Math.ceil(b.y1))
  if (x1 <= x0 || y1 <= y0) return
  const lay = layerAlone('blend-layer', L, frame, o, W, H)
  pixelBlendOnto(c, lay, L.opacity, L.blendMode, x0, y0, x1, y1)
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
let pairBuffers: [Ctx2D, Ctx2D] | null = null

function pairBuffer(w: number, h: number): [Ctx2D, Ctx2D] {
  if (!pairBuffers) {
    const make = (): Ctx2D => {
      const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
      return cv.getContext('2d') as Ctx2D
    }
    pairBuffers = [make(), make()]
  }
  for (const g of pairBuffers) {
    if (g.canvas.width !== w || g.canvas.height !== h) {
      g.canvas.width = w
      g.canvas.height = h
    }
  }
  return pairBuffers
}

/** Outgoing + incoming layer of a shader transition, blended per pixel. */
function drawShaderPair(c: CanvasRenderingContext2D, from: VisualLayer, to: VisualLayer, frame: ResolvedFrame, o: RenderOptions) {
  const tr = from.transition!
  const type = tr.type
  if (!isShaderTransition(type)) return
  const w = c.canvas.width
  const h = c.canvas.height
  const bufs = pairBuffer(w, h)
  const pair = [from, to]
  for (let i = 0; i < 2; i++) {
    const g = bufs[i]
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.globalAlpha = 1
    g.globalCompositeOperation = 'source-over'
    g.filter = 'none'
    g.clearRect(0, 0, w, h)
    g.setTransform(o.scale, 0, 0, o.scale, 0, 0)
    g.imageSmoothingEnabled = true
    g.imageSmoothingQuality = 'high'
    // Blend mode applies when the blended pair lands on the canvas, not inside the buffers.
    drawLayer(g as CanvasRenderingContext2D, { ...pair[i], blendMode: 'normal' }, frame, o)
  }
  let out: CanvasImageSource
  try {
    out = getTransitionBlender(o.processor?.kind === 'gpu' ? 'gpu' : 'cpu').blend(bufs[0], bufs[1], w, h, type, tr.progress)
  } catch (e) {
    // A lost context is counted in gpuLost (the next frame makes a new one); anything else is a bug.
    const msg = e instanceof Error ? e.message : String(e)
    if (msg !== 'WebGL context lost') transitionBlendStats.gpuError = msg
    out = getTransitionBlender('cpu').blend(bufs[0], bufs[1], w, h, type, tr.progress)
  }
  c.save()
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalAlpha = 1
  c.filter = 'none'
  c.globalCompositeOperation = from.blendMode === to.blendMode ? BLEND_OPS[from.blendMode] ?? 'source-over' : 'source-over'
  c.drawImage(out, 0, 0, w, h, 0, 0, w, h)
  c.restore()
}

let scratch: HTMLCanvasElement | OffscreenCanvas | null = null

/** A copy of `src` (device px) that stays valid while `src` is drawn over. */
function snapshot(src: HTMLCanvasElement | OffscreenCanvas): HTMLCanvasElement | OffscreenCanvas {
  if (!scratch) scratch = typeof document !== 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(1, 1)
  if (scratch.width !== src.width || scratch.height !== src.height) {
    scratch.width = src.width
    scratch.height = src.height
  }
  const sc = scratch.getContext('2d') as CanvasRenderingContext2D | null
  if (!sc) return src
  sc.setTransform(1, 0, 0, 1, 0, 0)
  sc.globalCompositeOperation = 'copy'
  sc.drawImage(src, 0, 0)
  return scratch
}

const NO_CROP = { left: 0, top: 0, right: 0, bottom: 0 }

/**
 * Adjustment layer: re-process everything drawn so far (the layers below) with
 * the layer's adjustments, mask, filter and effects, and draw the result back
 * over it at the layer's opacity. A mask limits where the look applies (outside
 * it the processed copy is transparent, so the untouched picture shows). Motion
 * effects (shake, zoom pulse) move the processed copy with the layer's box.
 */
function drawAdjustmentLayer(c: CanvasRenderingContext2D, L: VisualLayer, frame: ResolvedFrame, o: RenderOptions) {
  const target = c.canvas as HTMLCanvasElement | OffscreenCanvas
  const DW = target.width
  const DH = target.height
  if (!DW || !DH) return
  const params: ProcessParams = {
    crop: NO_CROP,
    chromaKey: L.chromaKey,
    adjustments: L.adjustments,
    mask: L.mask,
    masks: L.masks,
    radiusPx: 0,
    // Blur runs as a Gaussian pass (edges stay filled) when there is a pixel processor.
    look: layerLook(L, !!o.processor, frame.height),
    grade: layerGrade(L)
  }
  const blurPx = o.processor ? 0 : (L.adjustments.blur ?? 0) * 0.02 * frame.height * o.scale
  const b = L.box
  const moved =
    Math.abs(b.cx - frame.width / 2) > 1e-3 ||
    Math.abs(b.cy - frame.height / 2) > 1e-3 ||
    Math.abs(b.width - frame.width) > 1e-3 ||
    Math.abs(b.height - frame.height) > 1e-3 ||
    Math.abs(b.rotation) > 1e-6 ||
    b.flipH ||
    b.flipV
  const process = !!o.processor && needsProcessing(params)
  if (!process && blurPx <= 0.1 && !moved) return
  c.save()
  // Draw in canvas units, like every other layer (the context is scaled by o.scale).
  c.setTransform(o.scale, 0, 0, o.scale, 0, 0)
  c.globalAlpha = L.opacity
  c.globalCompositeOperation = 'source-over'
  if (blurPx > 0.1) c.filter = `blur(${blurPx.toFixed(2)}px)`
  c.translate(b.cx, b.cy)
  c.rotate((b.rotation * Math.PI) / 180)
  c.scale(b.flipH ? -1 : 1, b.flipV ? -1 : 1)
  const x = -b.width / 2
  const y = -b.height / 2
  if (process) {
    const r = o.processor!.process(target, DW, DH, DW, DH, params, false)
    c.drawImage(r.canvas, r.sx, r.sy, r.sw, r.sh, x, y, b.width, b.height)
  } else {
    c.drawImage(snapshot(target), 0, 0, DW, DH, x, y, b.width, b.height)
  }
  c.restore()
}

/** Preview only: grey checkerboard where the canvas is transparent (squares ~1/40 of the canvas height). */
function drawCheckerboard(c: CanvasRenderingContext2D, w: number, h: number): void {
  const sq = Math.max(4, h / 40)
  c.fillStyle = '#9a9a9a'
  c.fillRect(0, 0, w, h)
  c.fillStyle = '#6a6a6a'
  for (let y = 0, row = 0; y < h; y += sq, row++) for (let x = (row % 2) * sq; x < w; x += 2 * sq) c.fillRect(x, y, sq, sq)
}

/** Blurred, scaled-to-fill copy of the bottom-most media layer (CapCut "blur" canvas background). */
function drawBlurBackground(c: CanvasRenderingContext2D, frame: ResolvedFrame, amount: number, o: RenderOptions) {
  const base = frame.layers.find((l) => l.type === 'video' || l.type === 'image')
  const src = base ? o.sources.get(base) : null
  if (!src) return
  const s = Math.max(frame.width / src.width, frame.height / src.height)
  const w = src.width * s
  const h = src.height * s
  c.save()
  c.filter = `blur(${Math.max(1, amount * 0.06 * frame.height * o.scale).toFixed(1)}px) brightness(0.85)`
  // Overscan so blurred edges don't fade to transparent.
  const pad = amount * 0.08 * frame.height
  c.drawImage(src.image, (frame.width - w) / 2 - pad, (frame.height - h) / 2 - pad, w + pad * 2, h + pad * 2)
  c.restore()
}

/** A photo scaled to fill the canvas (VE-024 image background); black until it has loaded. */
function drawImageBackground(c: CanvasRenderingContext2D, frame: ResolvedFrame, mediaId: string, o: RenderOptions) {
  const src = o.sources.get(backgroundImageLayer(mediaId))
  if (!src || !src.width || !src.height) return
  const s = Math.max(frame.width / src.width, frame.height / src.height)
  const w = src.width * s
  const h = src.height * s
  c.drawImage(src.image, (frame.width - w) / 2, (frame.height - h) / 2, w, h)
}

/** Canvases compound clips are drawn into, by nesting depth and layer index (reused frame to frame). */
const nestedCanvases = new Map<string, HTMLCanvasElement | OffscreenCanvas>()
let nestDepth = 0

/**
 * Compound clips: draw each one's nested frame (transparent, canvas-sized at
 * the output scale) BEFORE any layer of this frame is drawn, so the shared
 * scratch buffers used while drawing layers are never in use by a nested
 * render. The pictures then act as the compound layers' sources (by clip id).
 */
function renderNestedSources(frame: ResolvedFrame, opts: RenderOptions): Map<string, LayerSource> | null {
  let out: Map<string, LayerSource> | null = null
  frame.layers.forEach((L, i) => {
    if (L.type !== 'compound' || !L.nested || L.opacity <= 0) return
    const w = Math.max(1, Math.round(frame.width * opts.scale))
    const h = Math.max(1, Math.round(frame.height * opts.scale))
    const key = `${nestDepth}:${i}`
    let cv = nestedCanvases.get(key)
    if (!cv) {
      cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h })
      nestedCanvases.set(key, cv)
    }
    if (cv.width !== w || cv.height !== h) {
      cv.width = w
      cv.height = h
    }
    const g = cv.getContext('2d') as CanvasRenderingContext2D | null
    if (!g) return
    nestDepth++
    try {
      renderFrame(g, L.nested, { ...opts, transparent: true })
    } finally {
      nestDepth--
    }
    ;(out ??= new Map()).set(L.clipId, { image: cv as unknown as LayerSource['image'], width: w, height: h, isStatic: false })
  })
  return out
}

/**
 * Draw `frame` into `c`, whose backing store is (frame.width × frame.height) × opts.scale.
 * Synchronous: all sources must already hold the right pixels.
 */
export function renderFrame(c: CanvasRenderingContext2D, frame: ResolvedFrame, opts: RenderOptions): void {
  const nested = renderNestedSources(frame, opts)
  if (nested) {
    const base = opts.sources
    opts = { ...opts, sources: { get: (L) => (L.type === 'compound' ? nested.get(L.clipId) ?? null : base.get(L)) } }
  }
  c.setTransform(1, 0, 0, 1, 0, 0)
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'
  c.filter = 'none'
  c.clearRect(0, 0, c.canvas.width, c.canvas.height)
  c.setTransform(opts.scale, 0, 0, opts.scale, 0, 0)
  const bg = frame.background
  if (!opts.transparent) {
    if (bg.type === 'transparent' && opts.placeholders) drawCheckerboard(c, frame.width, frame.height)
    else {
      // A transparent background in an opaque output (MP4, JPG, …) is black.
      c.fillStyle = bg.type === 'color' ? bg.color : '#000000'
      c.fillRect(0, 0, frame.width, frame.height)
    }
    if (bg.type === 'blur') drawBlurBackground(c, frame, bg.amount, opts)
    else if (bg.type === 'pattern') paintPattern(c, bg, frame.width, frame.height)
    else if (bg.type === 'image') drawImageBackground(c, frame, bg.mediaId, opts)
  }
  c.imageSmoothingEnabled = true
  c.imageSmoothingQuality = 'high'
  const layers = frame.layers
  // Shader transitions: find each incoming layer's outgoing partner (same type and progress).
  // The pair is drawn in the incoming layer's place; the outgoing layer is skipped.
  let partner: Map<number, number> | null = null
  for (let j = 0; j < layers.length; j++) {
    const tj = layers[j].transition
    if (!tj?.shader || tj.role !== 'to') continue
    for (let i = j - 1; i >= 0; i--) {
      const ti = layers[i].transition
      if (ti?.shader && ti.role === 'from' && ti.type === tj.type && ti.progress === tj.progress && !partner?.has(i)) {
        ;(partner ??= new Map()).set(i, j).set(j, i)
        break
      }
    }
  }
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    const tr = layer.transition
    if (tr?.shader) {
      const k = partner?.get(i)
      if (k !== undefined) {
        if (tr.role === 'to') drawShaderPair(c, layers[k], layer, frame, opts)
        continue
      }
      // Only one side is visible (the other is hidden or disabled): plain crossfade.
      drawLayer(c, tr.role === 'to' ? { ...layer, opacity: layer.opacity * tr.progress } : layer, frame, opts)
      continue
    }
    if (layer.type === 'adjustment') {
      if (layer.opacity > 0) drawAdjustmentLayer(c, layer, frame, opts)
    } else if (layer.trackMatte) drawMattedLayer(c, layer, frame, opts)
    else if (PIXEL_BLENDS.has(layer.blendMode)) drawPixelBlendLayer(c, layer, frame, opts)
    else if (layer.motionBlur) drawMotionBlurredLayer(c, layer, frame, opts)
    else drawLayer(c, layer, frame, opts)
  }
  c.setTransform(1, 0, 0, 1, 0, 0)
}
