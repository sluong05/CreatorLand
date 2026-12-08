/**
 * Pure math for editing layers directly on the preview canvas: move with
 * snapping guides, resize from any handle (proportional or free, from the
 * opposite edge or the centre), rotate with angle snapping, and on-canvas crop.
 *
 * Every gesture is computed from the state captured at pointer-down (never
 * accumulated), and returns new clip property values. Edits go through
 * `setAnimatable`, so a property that already has keyframes gets a keyframe at
 * the current time instead of losing its animation.
 */
import { evaluateProperty, keyframeAt, setPath, upsertKeyframe } from '../model/keyframes'
import type { Micros } from '../model/time'
import type { Crop, VisualClip } from '../model/types'
import { boxBounds, canvasToLocal, localToCanvas, rotate, type Pt } from './geometry'
import { fittedSize, type LayerBox, type ResolvedFrame } from './resolve'

// ---------------------------------------------------------------------------
// Writing properties
// ---------------------------------------------------------------------------

/** Set a numeric property; keyframed properties get a keyframe at clip-local `local` instead. */
export function setAnimatable(clip: VisualClip, path: string, value: number, local: Micros): void {
  const keys = clip.keyframes[path]
  if (keys && keys.length > 0) {
    const existing = keyframeAt(keys, local)
    if (existing) existing.value = value
    // New keys inherit the easing of the segment they split.
    else upsertKeyframe(clip.keyframes, path, local, value, keys.filter((k) => k.time < local).pop()?.easing ?? 'linear')
  } else setPath(clip, path, value)
}

export function getAnimatable(clip: VisualClip, path: string, local: Micros): number {
  return evaluateProperty(clip, path, local) ?? 0
}

// ---------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------

export interface Guide {
  axis: 'x' | 'y'
  /** Canvas px. */
  pos: number
}

export interface SnapTargets {
  xs: number[]
  ys: number[]
}

/** Canvas edges + centre, plus the edges/centres of other layers. */
export function snapTargets(frame: ResolvedFrame, excludeClipIds: ReadonlySet<string>): SnapTargets {
  const xs = [0, frame.width / 2, frame.width]
  const ys = [0, frame.height / 2, frame.height]
  for (const l of frame.layers) {
    if (excludeClipIds.has(l.clipId) || l.type === 'adjustment') continue
    const b = boxBounds(l.box)
    xs.push(b.left, (b.left + b.right) / 2, b.right)
    ys.push(b.top, (b.top + b.bottom) / 2, b.bottom)
  }
  return { xs, ys }
}

function snap1(cands: number[], targets: number[], threshold: number): { delta: number; pos: number } | null {
  let best: { delta: number; pos: number } | null = null
  for (const c of cands) {
    for (const t of targets) {
      const d = t - c
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, pos: t }
    }
  }
  return best
}

export interface MoveResult {
  dx: number
  dy: number
  guides: Guide[]
}

/**
 * Snap a move of `box` by (dx, dy) canvas px: the box's left/centre/right and
 * top/middle/bottom snap to targets within `threshold` px.
 */
export function snapMove(box: LayerBox, dx: number, dy: number, targets: SnapTargets | null, threshold: number): MoveResult {
  if (!targets) return { dx, dy, guides: [] }
  const b = boxBounds({ ...box, cx: box.cx + dx, cy: box.cy + dy })
  const sx = snap1([b.left, (b.left + b.right) / 2, b.right], targets.xs, threshold)
  const sy = snap1([b.top, (b.top + b.bottom) / 2, b.bottom], targets.ys, threshold)
  const guides: Guide[] = []
  if (sx) guides.push({ axis: 'x', pos: sx.pos })
  if (sy) guides.push({ axis: 'y', pos: sy.pos })
  return { dx: dx + (sx?.delta ?? 0), dy: dy + (sy?.delta ?? 0), guides }
}

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------

/** Handle position in the box's local axes: -1 = left/top, 0 = middle, 1 = right/bottom. */
export interface Handle {
  hx: -1 | 0 | 1
  hy: -1 | 0 | 1
}

export interface ResizeInput {
  box: LayerBox
  handle: Handle
  /** Pointer in canvas px. */
  pointer: Pt
  /** Keep the aspect ratio (corner handles). */
  proportional: boolean
  /** Scale around the centre instead of the opposite edge/corner. */
  fromCenter: boolean
  minSize?: number
}

export interface ResizeResult {
  /** Multipliers to apply to scaleX / scaleY. */
  kx: number
  ky: number
  /** Movement of the box centre, canvas px. */
  dcx: number
  dcy: number
}

export function resizeBox(i: ResizeInput): ResizeResult {
  const { box, handle } = i
  const min = i.minSize ?? 4
  const w = Math.max(1e-6, box.width)
  const h = Math.max(1e-6, box.height)
  const p = canvasToLocal(box, i.pointer)
  // Fixed point in local axes: the opposite edge/corner, or the centre.
  const ax = i.fromCenter ? 0 : (-handle.hx * w) / 2
  const ay = i.fromCenter ? 0 : (-handle.hy * h) / 2
  const k2 = i.fromCenter ? 2 : 1
  let nw = handle.hx !== 0 ? Math.max(min, handle.hx * (p.x - ax) * k2) : w
  let nh = handle.hy !== 0 ? Math.max(min, handle.hy * (p.y - ay) * k2) : h
  if (i.proportional) {
    const k = handle.hx !== 0 && handle.hy !== 0 ? Math.max(nw / w, nh / h) : handle.hx !== 0 ? nw / w : nh / h
    nw = w * k
    nh = h * k
  }
  // New centre in local axes (edges perpendicular to the drag stay centred).
  const cx = i.fromCenter || handle.hx === 0 ? 0 : ax + (handle.hx * nw) / 2
  const cy = i.fromCenter || handle.hy === 0 ? 0 : ay + (handle.hy * nh) / 2
  const c = rotate({ x: cx, y: cy }, box.rotation)
  return { kx: nw / w, ky: nh / h, dcx: c.x, dcy: c.y }
}

// ---------------------------------------------------------------------------
// Rotate
// ---------------------------------------------------------------------------

/** New rotation (deg) for a rotate drag from `start` to `pointer` around the box centre. */
export function rotateAngle(box: LayerBox, startRotation: number, start: Pt, pointer: Pt, snapStep: number | null): number {
  const a0 = Math.atan2(start.y - box.cy, start.x - box.cx)
  const a1 = Math.atan2(pointer.y - box.cy, pointer.x - box.cx)
  let r = startRotation + ((a1 - a0) * 180) / Math.PI
  if (snapStep) r = Math.round(r / snapStep) * snapStep
  else {
    // Gentle magnet to right angles.
    const nearest = Math.round(r / 90) * 90
    if (Math.abs(r - nearest) < 3) r = nearest
  }
  // Keep within (-360, 360) to avoid ever-growing numbers.
  r = r % 360
  return Math.round(r * 100) / 100
}

// ---------------------------------------------------------------------------
// Crop
// ---------------------------------------------------------------------------

export interface CropInput {
  box: LayerBox
  crop: Crop
  /** Intrinsic source size (px). */
  srcW: number
  srcH: number
  fit: VisualClip['visual']['fit']
  canvasW: number
  canvasH: number
  scaleX: number
  scaleY: number
  handle: Handle
  pointer: Pt
}

export interface CropResult {
  crop: Crop
  scaleX: number
  scaleY: number
  /** Centre movement in canvas px. */
  dcx: number
  dcy: number
}

const MIN_VISIBLE = 0.02

/**
 * Drag a crop edge/corner. The visible content keeps its on-screen size and
 * position (only the dragged side moves), whatever the fit mode: the scale is
 * compensated for the fit mode's re-fitting of the new visible size.
 */
export function cropDrag(i: CropInput): CropResult {
  const { box, crop } = i
  const visFx = 1 - crop.left - crop.right
  const visFy = 1 - crop.top - crop.bottom
  // On-screen px per source px (per axis).
  const pxX = box.width / Math.max(1e-6, i.srcW * visFx)
  const pxY = box.height / Math.max(1e-6, i.srcH * visFy)
  const p = canvasToLocal(box, i.pointer)
  // Flips mirror which source side is under which screen side.
  const sideX = (screenSide: -1 | 1) => ((box.flipH ? -screenSide : screenSide) === -1 ? 'left' : 'right') as 'left' | 'right'
  const sideY = (screenSide: -1 | 1) => ((box.flipV ? -screenSide : screenSide) === -1 ? 'top' : 'bottom') as 'top' | 'bottom'
  const next: Crop = { ...crop }
  let dLocalX = 0
  let dLocalY = 0
  if (i.handle.hx !== 0) {
    const edge = (i.handle.hx * box.width) / 2
    const movePx = (p.x - edge) * i.handle.hx // >0 = outward (uncrop)
    const side = sideX(i.handle.hx)
    const other = side === 'left' ? next.right : next.left
    const v = Math.min(Math.max(0, crop[side] - movePx / pxX / i.srcW), 1 - other - MIN_VISIBLE)
    const actualPx = (crop[side] - v) * i.srcW * pxX
    next[side] = v
    dLocalX = (i.handle.hx * actualPx) / 2
  }
  if (i.handle.hy !== 0) {
    const edge = (i.handle.hy * box.height) / 2
    const movePx = (p.y - edge) * i.handle.hy
    const side = sideY(i.handle.hy)
    const other = side === 'top' ? next.bottom : next.top
    const v = Math.min(Math.max(0, crop[side] - movePx / pxY / i.srcH), 1 - other - MIN_VISIBLE)
    const actualPx = (crop[side] - v) * i.srcH * pxY
    next[side] = v
    dLocalY = (i.handle.hy * actualPx) / 2
  }
  // Re-fit the new visible size and compensate the scale so pixels stay put.
  const visW = i.srcW * (1 - next.left - next.right)
  const visH = i.srcH * (1 - next.top - next.bottom)
  const fitted = fittedSize(i.fit, visW, visH, i.canvasW, i.canvasH)
  const scaleX = (pxX * visW) / fitted.width
  const scaleY = (pxY * visH) / fitted.height
  const c = rotate({ x: dLocalX, y: dLocalY }, box.rotation)
  return { crop: next, scaleX, scaleY, dcx: c.x, dcy: c.y }
}

/** Canvas-space corners of the FULL (uncropped) source for crop mode's ghost outline. */
export function uncroppedBox(box: LayerBox, crop: Crop): LayerBox {
  const visFx = Math.max(1e-6, 1 - crop.left - crop.right)
  const visFy = Math.max(1e-6, 1 - crop.top - crop.bottom)
  const fw = box.width / visFx
  const fh = box.height / visFy
  const sl = box.flipH ? crop.right : crop.left
  const sr = box.flipH ? crop.left : crop.right
  const st = box.flipV ? crop.bottom : crop.top
  const sb = box.flipV ? crop.top : crop.bottom
  const off = { x: ((sl - sr) * fw) / 2, y: ((st - sb) * fh) / 2 }
  const c = localToCanvas(box, { x: -off.x, y: -off.y })
  return { ...box, cx: c.x, cy: c.y, width: fw, height: fh }
}
