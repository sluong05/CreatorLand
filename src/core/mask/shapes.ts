/**
 * Mask shapes as vector paths.
 *
 * Rectangle / ellipse / linear / mirror are drawn analytically by the layer
 * shaders (signed distance). Star, polygon, heart and pen masks are turned
 * into path commands here, in the layer's OUTPUT pixel space, then rasterized
 * and converted to a signed distance field (core/mask/sdf.ts) so feather and
 * expansion behave exactly like they do for the analytic shapes. The same
 * commands drive the dashed outline on the preview canvas.
 *
 * Mask unit space: every shape lives in a unit box (0..1) that is mapped onto
 * the layer through the mask's center, size and rotation:
 *   layerPx = center·size_px + R(rotation) · ((u - 0.5) · maskSize·layerSize)
 * Pen anchors are stored in that unit space, so a fresh pen mask (center 0.5,
 * size 1×1, rotation 0) is drawn directly in layer space, and moving / scaling /
 * rotating the mask moves the whole path.
 */
import type { Mask, MaskPoint, MaskShape } from '../model/types'

export type PathCmd =
  | { op: 'M'; x: number; y: number }
  | { op: 'L'; x: number; y: number }
  | { op: 'Q'; cx: number; cy: number; x: number; y: number }
  | { op: 'C'; c1x: number; c1y: number; c2x: number; c2y: number; x: number; y: number }
  | { op: 'Z' }

/** Shapes the shaders draw analytically. */
export const ANALYTIC_MASKS: ReadonlySet<MaskShape> = new Set(['rectangle', 'ellipse', 'linear', 'mirror'])
/** Shapes rendered through a rasterized signed distance field. */
export const RASTER_MASKS: ReadonlySet<MaskShape> = new Set(['star', 'polygon', 'heart', 'text', 'pen'])

export const MASK_SHAPES: { id: MaskShape; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'rectangle', label: 'Rectangle (rounded)' },
  { id: 'ellipse', label: 'Circle / ellipse' },
  { id: 'linear', label: 'Linear (split)' },
  { id: 'mirror', label: 'Mirror (band)' },
  { id: 'star', label: 'Star' },
  { id: 'polygon', label: 'Polygon' },
  { id: 'heart', label: 'Heart' },
  { id: 'text', label: 'Text' },
  { id: 'pen', label: 'Pen (custom path)' }
]

export const DEFAULT_MASK_FONT = 'Helvetica Neue, Helvetica, Arial, sans-serif'

export type FullMask = Required<Mask>

/** The mask with every optional field filled in (older projects lack the newer ones). */
export function maskWithDefaults(m: Mask): FullMask {
  return {
    ...m,
    expansion: m.expansion ?? 0,
    sides: m.sides ?? 5,
    innerRadius: m.innerRadius ?? 0.45,
    text: m.text ?? 'TEXT',
    fontFamily: m.fontFamily ?? DEFAULT_MASK_FONT,
    bold: m.bold ?? true,
    points: m.points ?? [],
    closed: m.closed ?? false
  }
}

/** Geometry to start a shape with when it is first picked. */
export function initialMaskGeometry(shape: MaskShape): Partial<Mask> {
  const base = { centerX: 0.5, centerY: 0.5, rotation: 0 }
  switch (shape) {
    case 'mirror':
      return { ...base, width: 1, height: 0.4 }
    case 'pen':
      return { ...base, width: 1, height: 1 }
    case 'text':
      return { ...base, width: 0.9, height: 0.5 }
    default:
      return { ...base, width: 0.6, height: 0.6 }
  }
}

/** Unit-space point (0..1 of the mask box) -> layer px. */
export function maskUnitToLayer(m: Mask, w: number, h: number, u: number, v: number): { x: number; y: number } {
  const dx = (u - 0.5) * m.width * w
  const dy = (v - 0.5) * m.height * h
  const r = (m.rotation * Math.PI) / 180
  const cs = Math.cos(r)
  const sn = Math.sin(r)
  return { x: m.centerX * w + dx * cs - dy * sn, y: m.centerY * h + dx * sn + dy * cs }
}

/** Inverse of maskUnitToLayer (zero-sized masks map to the center). */
export function layerToMaskUnit(m: Mask, w: number, h: number, x: number, y: number): { x: number; y: number } {
  const r = (-m.rotation * Math.PI) / 180
  const cs = Math.cos(r)
  const sn = Math.sin(r)
  const px = x - m.centerX * w
  const py = y - m.centerY * h
  const dx = px * cs - py * sn
  const dy = px * sn + py * cs
  const sw = m.width * w
  const sh = m.height * h
  return { x: 0.5 + (Math.abs(sw) > 1e-9 ? dx / sw : 0), y: 0.5 + (Math.abs(sh) > 1e-9 ? dy / sh : 0) }
}

/** Corner points of a star (alternating outer/inner) or regular polygon, unit space, first point up. */
export function starVertices(sides: number, inner: number, star: boolean): { x: number; y: number }[] {
  const n = Math.max(3, Math.min(24, Math.round(sides)))
  const count = star ? n * 2 : n
  const out: { x: number; y: number }[] = []
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count
    const r = star && i % 2 === 1 ? 0.5 * Math.max(0.05, Math.min(1, inner)) : 0.5
    out.push({ x: 0.5 + r * Math.cos(a), y: 0.5 + r * Math.sin(a) })
  }
  return out
}

/** Closed polygon through `pts` with corners rounded by `round` (0..1 of half the shorter adjacent edge). */
function roundedPolygon(pts: { x: number; y: number }[], round: number): PathCmd[] {
  const n = pts.length
  if (round <= 1e-4) return [{ op: 'M', ...pts[0] }, ...pts.slice(1).map((p) => ({ op: 'L' as const, ...p })), { op: 'Z' }]
  const cmds: PathCmd[] = []
  const k = Math.min(1, round) * 0.5
  for (let i = 0; i < n; i++) {
    const p = pts[i]
    const a = pts[(i + n - 1) % n]
    const b = pts[(i + 1) % n]
    const la = Math.hypot(a.x - p.x, a.y - p.y)
    const lb = Math.hypot(b.x - p.x, b.y - p.y)
    const d = k * Math.min(la, lb)
    const p1 = { x: p.x + ((a.x - p.x) / (la || 1)) * d, y: p.y + ((a.y - p.y) / (la || 1)) * d }
    const p2 = { x: p.x + ((b.x - p.x) / (lb || 1)) * d, y: p.y + ((b.y - p.y) / (lb || 1)) * d }
    cmds.push({ op: i === 0 ? 'M' : 'L', ...p1 })
    cmds.push({ op: 'Q', cx: p.x, cy: p.y, x: p2.x, y: p2.y })
  }
  cmds.push({ op: 'Z' })
  return cmds
}

/** A symmetric heart filling the unit box (cubic beziers). */
function heartPath(): PathCmd[] {
  return [
    { op: 'M', x: 0.5, y: 0.27 },
    { op: 'C', c1x: 0.42, c1y: 0.04, c2x: 0.0, c2y: 0.02, x: 0.0, y: 0.3 },
    { op: 'C', c1x: 0.0, c1y: 0.56, c2x: 0.3, c2y: 0.74, x: 0.5, y: 1.0 },
    { op: 'C', c1x: 0.7, c1y: 0.74, c2x: 1.0, c2y: 0.56, x: 1.0, y: 0.3 },
    { op: 'C', c1x: 1.0, c1y: 0.02, c2x: 0.58, c2y: 0.04, x: 0.5, y: 0.27 },
    { op: 'Z' }
  ]
}

/** Closed bezier path through pen anchors (unit space). Fewer than 2 points = nothing. */
export function penPath(points: readonly MaskPoint[], close = true): PathCmd[] {
  if (points.length < 2) return []
  const cmds: PathCmd[] = [{ op: 'M', x: points[0].x, y: points[0].y }]
  const seg = (a: MaskPoint, b: MaskPoint) => {
    if (!a.outX && !a.outY && !b.inX && !b.inY) cmds.push({ op: 'L', x: b.x, y: b.y })
    else cmds.push({ op: 'C', c1x: a.x + a.outX, c1y: a.y + a.outY, c2x: b.x + b.inX, c2y: b.y + b.inY, x: b.x, y: b.y })
  }
  for (let i = 1; i < points.length; i++) seg(points[i - 1], points[i])
  if (!close) return cmds
  seg(points[points.length - 1], points[0])
  cmds.push({ op: 'Z' })
  return cmds
}

/** Unit-space path for a raster shape (text is laid out by the renderer, so it returns []). */
export function maskUnitPath(m: FullMask): PathCmd[] {
  switch (m.shape) {
    case 'star':
      return roundedPolygon(starVertices(m.sides, m.innerRadius, true), m.roundness)
    case 'polygon':
      return roundedPolygon(starVertices(m.sides, 1, false), m.roundness)
    case 'heart':
      return heartPath()
    case 'pen':
      return penPath(m.points)
    case 'ellipse': {
      const k = 0.5 * 0.5523
      return [
        { op: 'M', x: 0.5, y: 0 },
        { op: 'C', c1x: 0.5 + k, c1y: 0, c2x: 1, c2y: 0.5 - k, x: 1, y: 0.5 },
        { op: 'C', c1x: 1, c1y: 0.5 + k, c2x: 0.5 + k, c2y: 1, x: 0.5, y: 1 },
        { op: 'C', c1x: 0.5 - k, c1y: 1, c2x: 0, c2y: 0.5 + k, x: 0, y: 0.5 },
        { op: 'C', c1x: 0, c1y: 0.5 - k, c2x: 0.5 - k, c2y: 0, x: 0.5, y: 0 },
        { op: 'Z' }
      ]
    }
    default:
      return []
  }
}

/**
 * Outline of any mask in layer px (for the preview overlay). Linear / mirror
 * masks return their edge line(s) clipped to a generous length.
 */
export function maskOutlineLayer(mask: Mask, w: number, h: number): PathCmd[] {
  const m = maskWithDefaults(mask)
  if (m.shape === 'none' || m.shape === 'text') return []
  const r = (m.rotation * Math.PI) / 180
  const cs = Math.cos(r)
  const sn = Math.sin(r)
  const cx = m.centerX * w
  const cy = m.centerY * h
  const toLayer = (x: number, y: number) => ({ x: cx + x * cs - y * sn, y: cy + x * sn + y * cs })
  const L = Math.hypot(w, h)
  if (m.shape === 'linear' || m.shape === 'mirror') {
    const ys = m.shape === 'linear' ? [0] : [-(m.height * h) / 2, (m.height * h) / 2]
    const out: PathCmd[] = []
    for (const y of ys) out.push({ op: 'M', ...toLayer(-L, y) }, { op: 'L', ...toLayer(L, y) })
    return out
  }
  if (m.shape === 'rectangle') {
    const hx = Math.abs(m.width * w) / 2
    const hy = Math.abs(m.height * h) / 2
    const rr = Math.min(1, m.roundness) * Math.min(hx, hy)
    if (rr < 0.01) return [{ op: 'M', ...toLayer(-hx, -hy) }, { op: 'L', ...toLayer(hx, -hy) }, { op: 'L', ...toLayer(hx, hy) }, { op: 'L', ...toLayer(-hx, hy) }, { op: 'Z' }]
    const k = rr * 0.5523
    const out: PathCmd[] = [{ op: 'M', ...toLayer(-hx + rr, -hy) }]
    const corner = (x0: number, y0: number, c1: [number, number], c2: [number, number], x1: number, y1: number) => {
      out.push({ op: 'L', ...toLayer(x0, y0) })
      const a = toLayer(...c1)
      const b = toLayer(...c2)
      out.push({ op: 'C', c1x: a.x, c1y: a.y, c2x: b.x, c2y: b.y, ...toLayer(x1, y1) })
    }
    corner(hx - rr, -hy, [hx - rr + k, -hy], [hx, -hy + rr - k], hx, -hy + rr)
    corner(hx, hy - rr, [hx, hy - rr + k], [hx - rr + k, hy], hx - rr, hy)
    corner(-hx + rr, hy, [-hx + rr - k, hy], [-hx, hy - rr + k], -hx, hy - rr)
    corner(-hx, -hy + rr, [-hx, -hy + rr - k], [-hx + rr - k, -hy], -hx + rr, -hy)
    out.push({ op: 'Z' })
    return out
  }
  return pathToLayer(maskUnitPath(m), m, w, h)
}

/** Map a unit-space path into layer px through the mask's center/size/rotation. */
export function pathToLayer(cmds: readonly PathCmd[], m: Mask, w: number, h: number): PathCmd[] {
  const t = (x: number, y: number) => maskUnitToLayer(m, w, h, x, y)
  return cmds.map((c) => {
    switch (c.op) {
      case 'M':
      case 'L':
        return { op: c.op, ...t(c.x, c.y) }
      case 'Q': {
        const cp = t(c.cx, c.cy)
        return { op: 'Q', cx: cp.x, cy: cp.y, ...t(c.x, c.y) }
      }
      case 'C': {
        const a = t(c.c1x, c.c1y)
        const b = t(c.c2x, c.c2y)
        return { op: 'C', c1x: a.x, c1y: a.y, c2x: b.x, c2y: b.y, ...t(c.x, c.y) }
      }
      default:
        return c
    }
  })
}

/** Minimal 2D path sink (CanvasRenderingContext2D and Path2D both satisfy it). */
export interface PathSink {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void
  closePath(): void
}

export function tracePath(sink: PathSink, cmds: readonly PathCmd[]): void {
  for (const c of cmds) {
    if (c.op === 'M') sink.moveTo(c.x, c.y)
    else if (c.op === 'L') sink.lineTo(c.x, c.y)
    else if (c.op === 'Q') sink.quadraticCurveTo(c.cx, c.cy, c.x, c.y)
    else if (c.op === 'C') sink.bezierCurveTo(c.c1x, c.c1y, c.c2x, c.c2y, c.x, c.y)
    else sink.closePath()
  }
}

/** SVG path data for an outline. */
export function pathToSvg(cmds: readonly PathCmd[]): string {
  const f = (n: number) => (Math.round(n * 100) / 100).toString()
  return cmds
    .map((c) => {
      if (c.op === 'M' || c.op === 'L') return `${c.op}${f(c.x)},${f(c.y)}`
      if (c.op === 'Q') return `Q${f(c.cx)},${f(c.cy)} ${f(c.x)},${f(c.y)}`
      if (c.op === 'C') return `C${f(c.c1x)},${f(c.c1y)} ${f(c.c2x)},${f(c.c2y)} ${f(c.x)},${f(c.y)}`
      return 'Z'
    })
    .join(' ')
}

/** Even-odd-free point-in-path test on a flattened path (unit tests / hit testing). */
export function flattenPath(cmds: readonly PathCmd[], steps = 16): { x: number; y: number }[][] {
  const polys: { x: number; y: number }[][] = []
  let cur: { x: number; y: number }[] = []
  let last = { x: 0, y: 0 }
  for (const c of cmds) {
    if (c.op === 'M') {
      if (cur.length) polys.push(cur)
      cur = [{ x: c.x, y: c.y }]
      last = { x: c.x, y: c.y }
    } else if (c.op === 'L') {
      cur.push({ x: c.x, y: c.y })
      last = { x: c.x, y: c.y }
    } else if (c.op === 'Q') {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        const u = 1 - t
        cur.push({ x: u * u * last.x + 2 * u * t * c.cx + t * t * c.x, y: u * u * last.y + 2 * u * t * c.cy + t * t * c.y })
      }
      last = { x: c.x, y: c.y }
    } else if (c.op === 'C') {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps
        const u = 1 - t
        cur.push({
          x: u * u * u * last.x + 3 * u * u * t * c.c1x + 3 * u * t * t * c.c2x + t * t * t * c.x,
          y: u * u * u * last.y + 3 * u * u * t * c.c1y + 3 * u * t * t * c.c2y + t * t * t * c.y
        })
      }
      last = { x: c.x, y: c.y }
    }
  }
  if (cur.length) polys.push(cur)
  return polys
}

/** Nonzero-winding point-in-polygon over flattened sub-paths (matches canvas fill()). */
export function pointInPath(polys: { x: number; y: number }[][], x: number, y: number): boolean {
  let wind = 0
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]
      const b = poly[(i + 1) % poly.length]
      if (a.y <= y) {
        if (b.y > y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) > 0) wind++
      } else if (b.y <= y && (b.x - a.x) * (y - a.y) - (x - a.x) * (b.y - a.y) < 0) wind--
    }
  }
  return wind !== 0
}

/** Layer box as resolved for the canvas (subset of LayerBox, avoids an import cycle). */
export interface MaskBox {
  cx: number
  cy: number
  width: number
  height: number
  rotation: number
  flipH: boolean
  flipV: boolean
}

/** Layer px (0..w, 0..h of the unflipped layer) -> canvas px. */
export function layerPxToCanvas(box: MaskBox, x: number, y: number): { x: number; y: number } {
  const w = Math.abs(box.width)
  const h = Math.abs(box.height)
  const lx = (x - w / 2) * (box.flipH ? -1 : 1)
  const ly = (y - h / 2) * (box.flipV ? -1 : 1)
  const a = (box.rotation * Math.PI) / 180
  return { x: box.cx + lx * Math.cos(a) - ly * Math.sin(a), y: box.cy + lx * Math.sin(a) + ly * Math.cos(a) }
}

/** Canvas px -> layer px (inverse of layerPxToCanvas). */
export function canvasToLayerPx(box: MaskBox, x: number, y: number): { x: number; y: number } {
  const w = Math.abs(box.width)
  const h = Math.abs(box.height)
  const a = (-box.rotation * Math.PI) / 180
  const dx = x - box.cx
  const dy = y - box.cy
  const lx = (dx * Math.cos(a) - dy * Math.sin(a)) * (box.flipH ? -1 : 1)
  const ly = (dx * Math.sin(a) + dy * Math.cos(a)) * (box.flipV ? -1 : 1)
  return { x: lx + w / 2, y: ly + h / 2 }
}

/** Mask unit point -> canvas px. */
export function maskUnitToCanvas(box: MaskBox, m: Mask, u: number, v: number): { x: number; y: number } {
  const w = Math.abs(box.width)
  const h = Math.abs(box.height)
  const p = maskUnitToLayer(m, w, h, u, v)
  return layerPxToCanvas(box, p.x, p.y)
}

/** Canvas px -> mask unit point. */
export function canvasToMaskUnit(box: MaskBox, m: Mask, x: number, y: number): { x: number; y: number } {
  const w = Math.abs(box.width)
  const h = Math.abs(box.height)
  const p = canvasToLayerPx(box, x, y)
  return layerToMaskUnit(m, w, h, p.x, p.y)
}

/** Outline of the mask in canvas px as SVG path data. */
export function maskOutlineSvg(box: MaskBox, m: Mask, openPen = false): string {
  const w = Math.abs(box.width)
  const h = Math.abs(box.height)
  const t = (x: number, y: number) => layerPxToCanvas(box, x, y)
  const layerCmds = openPen && m.shape === 'pen' ? pathToLayer(penPath(m.points ?? [], false), m, w, h) : maskOutlineLayer(m, w, h)
  const cmds = layerCmds.map((c): PathCmd => {
    if (c.op === 'M' || c.op === 'L') return { op: c.op, ...t(c.x, c.y) }
    if (c.op === 'Q') {
      const cp = t(c.cx, c.cy)
      return { op: 'Q', cx: cp.x, cy: cp.y, ...t(c.x, c.y) }
    }
    if (c.op === 'C') {
      const a = t(c.c1x, c.c1y)
      const b = t(c.c2x, c.c2y)
      return { op: 'C', c1x: a.x, c1y: a.y, c2x: b.x, c2y: b.y, ...t(c.x, c.y) }
    }
    return c
  })
  return pathToSvg(cmds)
}
