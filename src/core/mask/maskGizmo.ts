/**
 * On-canvas mask handles (MK-010): where the handles of a shape mask sit and
 * what dragging each one does. Pure maths in layer pixels (the layer box's own
 * unrotated space, origin top-left, same scale as canvas px), so it works for
 * rotated / flipped layers; the overlay converts pointer positions with
 * `canvasToLayerPx` and handle positions with `layerPxToCanvas`.
 *
 * Mask geometry is normalized to the layer: centerX/Y and width/height are
 * fractions of the layer box, rotation in degrees, feather and roundness as in
 * types.ts (feather = fraction of the layer's smaller side; corner radius =
 * roundness × the smaller half-size).
 */
import type { Mask, MaskShape } from '../model/types'

export interface Pt {
  x: number
  y: number
}

export type MaskHandle =
  | { kind: 'move' }
  | { kind: 'resize'; hx: -1 | 0 | 1; hy: -1 | 0 | 1 }
  | { kind: 'rotate' }
  | { kind: 'feather' }
  | { kind: 'round' }

/** The subset of the mask the handles change (all keyframable numbers). */
export type MaskGeometry = Pick<Mask, 'centerX' | 'centerY' | 'width' | 'height' | 'rotation' | 'feather' | 'roundness'>

/** Distance (layer px ≈ canvas px) of the rotate knob beyond the top edge, before dividing by the view scale. */
export const ROTATE_OFFSET = 26
/** Gap between the bottom edge and the feather arrow at feather 0. */
export const FEATHER_OFFSET = 14

/** Which handles a shape gets. Linear: a line (move, rotate, feather); mirror: a band (height only). */
export function handlesFor(shape: MaskShape): MaskHandle[] {
  if (shape === 'none') return []
  const out: MaskHandle[] = [{ kind: 'move' }, { kind: 'rotate' }, { kind: 'feather' }]
  if (shape === 'linear') return out
  if (shape === 'mirror') return [...out, { kind: 'resize', hx: 0, hy: -1 }, { kind: 'resize', hx: 0, hy: 1 }]
  for (const hy of [-1, 0, 1] as const) for (const hx of [-1, 0, 1] as const) if (hx || hy) out.push({ kind: 'resize', hx, hy })
  if (shape === 'rectangle' || shape === 'star' || shape === 'polygon') out.push({ kind: 'round' })
  return out
}

function rot(p: Pt, deg: number): Pt {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}

/** Mask frame in layer px: centre, half sizes and rotation. */
function frameOf(m: MaskGeometry, w: number, h: number) {
  return { c: { x: m.centerX * w, y: m.centerY * h }, hw: (Math.abs(m.width) * w) / 2, hh: (Math.abs(m.height) * h) / 2, rot: m.rotation }
}

/** Mask-local offset (unrotated, from the centre) → layer px. */
function toLayer(m: MaskGeometry, w: number, h: number, local: Pt): Pt {
  const f = frameOf(m, w, h)
  const r = rot(local, f.rot)
  return { x: f.c.x + r.x, y: f.c.y + r.y }
}

/** Layer px → mask-local offset from the centre (unrotated). */
export function toMaskLocal(m: MaskGeometry, w: number, h: number, p: Pt): Pt {
  const f = frameOf(m, w, h)
  return rot({ x: p.x - f.c.x, y: p.y - f.c.y }, -f.rot)
}

/** Position (layer px) of a handle. `px` = one screen pixel in layer px (offsets stay constant on screen). */
export function handlePosition(m: MaskGeometry, w: number, h: number, handle: MaskHandle, px = 1): Pt {
  const f = frameOf(m, w, h)
  switch (handle.kind) {
    case 'move':
      return { ...f.c }
    case 'resize':
      return toLayer(m, w, h, { x: handle.hx * f.hw, y: handle.hy * f.hh })
    case 'rotate':
      return toLayer(m, w, h, { x: 0, y: -f.hh - ROTATE_OFFSET * px })
    case 'feather':
      return toLayer(m, w, h, { x: 0, y: f.hh + FEATHER_OFFSET * px + m.feather * Math.min(w, h) })
    case 'round': {
      const r = Math.min(1, Math.max(0, m.roundness)) * Math.min(f.hw, f.hh)
      // On the top-left corner's diagonal, at the corner radius (the arc's centre direction).
      return toLayer(m, w, h, { x: -f.hw + r, y: -f.hh + r })
    }
  }
}

export interface MaskDragInput {
  handle: MaskHandle
  /** Geometry when the drag started. */
  start: MaskGeometry
  /** Pointer at drag start and now, layer px. */
  from: Pt
  to: Pt
  /** Layer box size (px). */
  w: number
  h: number
  /** One screen pixel in layer px. */
  px?: number
  /** Resize keeping the aspect (corner handles). */
  proportional?: boolean
  /** Resize around the centre instead of the opposite edge. */
  fromCenter?: boolean
  /** Snap rotation to this many degrees. */
  snapDeg?: number | null
}

const MIN_SIZE = 0.01

/** New geometry fields for a drag (only the ones the handle changes). */
export function dragMask(i: MaskDragInput): Partial<MaskGeometry> {
  const { start: m, w, h, handle } = i
  const px = i.px ?? 1
  const f = frameOf(m, w, h)
  switch (handle.kind) {
    case 'move':
      return { centerX: m.centerX + (i.to.x - i.from.x) / w, centerY: m.centerY + (i.to.y - i.from.y) / h }
    case 'rotate': {
      const a0 = Math.atan2(i.from.y - f.c.y, i.from.x - f.c.x)
      const a1 = Math.atan2(i.to.y - f.c.y, i.to.x - f.c.x)
      let r = m.rotation + ((a1 - a0) * 180) / Math.PI
      r = ((((r + 180) % 360) + 360) % 360) - 180
      if (i.snapDeg) r = Math.round(r / i.snapDeg) * i.snapDeg
      return { rotation: Math.round(r * 100) / 100 }
    }
    case 'feather': {
      const lp = toMaskLocal(m, w, h, i.to)
      const d = lp.y - f.hh - FEATHER_OFFSET * px
      return { feather: Math.min(1, Math.max(0, d / Math.min(w, h))) }
    }
    case 'round': {
      const lp = toMaskLocal(m, w, h, i.to)
      const s = Math.min(f.hw, f.hh)
      if (s <= 0) return { roundness: m.roundness }
      // Distance travelled from the corner along the diagonal.
      const d = ((lp.x + f.hw) + (lp.y + f.hh)) / 2
      return { roundness: Math.min(1, Math.max(0, d / s)) }
    }
    case 'resize': {
      const lp = toMaskLocal(m, w, h, i.to)
      let hw = f.hw
      let hh = f.hh
      let cx = 0
      let cy = 0
      if (handle.hx) {
        if (i.fromCenter) hw = Math.abs(lp.x)
        else {
          const anchor = -handle.hx * f.hw
          hw = Math.max(0, (lp.x - anchor) * handle.hx) / 2
          cx = anchor + handle.hx * hw
        }
      }
      if (handle.hy) {
        if (i.fromCenter) hh = Math.abs(lp.y)
        else {
          const anchor = -handle.hy * f.hh
          hh = Math.max(0, (lp.y - anchor) * handle.hy) / 2
          cy = anchor + handle.hy * hh
        }
      }
      if (i.proportional && handle.hx && handle.hy && f.hw > 0 && f.hh > 0) {
        const k = Math.max(hw / f.hw, hh / f.hh)
        hw = f.hw * k
        hh = f.hh * k
        if (!i.fromCenter) {
          cx = -handle.hx * f.hw + handle.hx * hw
          cy = -handle.hy * f.hh + handle.hy * hh
        }
      }
      const c = toLayer(m, w, h, { x: cx, y: cy })
      return {
        centerX: c.x / w,
        centerY: c.y / h,
        width: Math.max(MIN_SIZE, (hw * 2) / w),
        height: Math.max(MIN_SIZE, (hh * 2) / h)
      }
    }
  }
}
