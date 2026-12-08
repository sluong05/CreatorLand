/**
 * Geometry of resolved layers in canvas space: corners, hit testing and
 * conversions between canvas and layer-local coordinates. Used by the preview's
 * on-canvas editing (select, move, resize, rotate, crop) and by tests.
 */
import type { LayerBox, ResolvedFrame, VisualLayer } from './resolve'

export interface Pt {
  x: number
  y: number
}

const rad = (deg: number) => (deg * Math.PI) / 180

/** Rotate a vector by `deg` clockwise (canvas y points down). */
export function rotate(p: Pt, deg: number): Pt {
  const a = rad(deg)
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}

/** Canvas point -> layer-local offset from the box center along the box's own (unrotated) axes. */
export function canvasToLocal(box: LayerBox, p: Pt): Pt {
  return rotate({ x: p.x - box.cx, y: p.y - box.cy }, -box.rotation)
}

/** Layer-local offset (from center, box axes) -> canvas point. */
export function localToCanvas(box: LayerBox, p: Pt): Pt {
  const r = rotate(p, box.rotation)
  return { x: box.cx + r.x, y: box.cy + r.y }
}

/** Corners in canvas px: top-left, top-right, bottom-right, bottom-left (of the unflipped box). */
export function layerCorners(box: LayerBox): Pt[] {
  const hw = box.width / 2
  const hh = box.height / 2
  return [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh }
  ].map((p) => localToCanvas(box, p))
}

export function pointInBox(box: LayerBox, p: Pt, tolerance = 0): boolean {
  const l = canvasToLocal(box, p)
  return Math.abs(l.x) <= box.width / 2 + tolerance && Math.abs(l.y) <= box.height / 2 + tolerance
}

/** Axis-aligned bounds of a (possibly rotated) box. */
export function boxBounds(box: LayerBox): { left: number; top: number; right: number; bottom: number } {
  const cs = layerCorners(box)
  return {
    left: Math.min(...cs.map((c) => c.x)),
    top: Math.min(...cs.map((c) => c.y)),
    right: Math.max(...cs.map((c) => c.x)),
    bottom: Math.max(...cs.map((c) => c.y))
  }
}

/**
 * Top-most layer under a canvas point. `exclude` lets the caller skip layers
 * (e.g. on locked tracks). Fully transparent layers are not hit.
 */
export function hitTestLayers(frame: ResolvedFrame, p: Pt, exclude?: (l: VisualLayer) => boolean): VisualLayer | null {
  for (let i = frame.layers.length - 1; i >= 0; i--) {
    const l = frame.layers[i]
    if (l.opacity <= 0.001 || l.type === 'adjustment' || exclude?.(l)) continue
    if (pointInBox(l.box, p)) return l
  }
  return null
}

/** All layers under a point, top-most first (for "select layer below" cycling). */
export function layersAt(frame: ResolvedFrame, p: Pt, exclude?: (l: VisualLayer) => boolean): VisualLayer[] {
  const out: VisualLayer[] = []
  for (let i = frame.layers.length - 1; i >= 0; i--) {
    const l = frame.layers[i]
    if (l.opacity <= 0.001 || l.type === 'adjustment' || exclude?.(l)) continue
    if (pointInBox(l.box, p)) out.push(l)
  }
  return out
}
