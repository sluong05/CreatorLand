/**
 * Global (camera) motion between consecutive grayscale frames, for video
 * stabilization. No DOM, no Node.
 *
 * Per frame pair:
 *  1. pick up to ~110 textured blocks on a grid in the previous frame
 *     (Shi–Tomasi corner score, so straight court lines alone don't count);
 *  2. find each block in the current frame: exhaustive SAD search on 4×
 *     downsampled frames around the previous frame's motion, refined on the
 *     2× and full-resolution frames within ±1 px, then sub-pixel by parabola
 *     fitting;
 *  3. fit a similarity transform (shift, rotation, zoom) to the block
 *     displacements with RANSAC, so moving players and the ball are ignored,
 *     then least squares on the inliers.
 */
import type { GrayFrame } from '../tracking/tracker'

/** Motion of the image content from the previous frame to this one, about the frame centre. */
export interface FrameMotion {
  /** Shift in px of the analysis frame. */
  dx: number
  dy: number
  /** Rotation, radians (positive = clockwise in image coordinates, y down). */
  da: number
  /** log of the zoom factor. */
  ds: number
  /** False when too few blocks agreed (scene cut, blur, flat image): motion is reported as 0. */
  ok: boolean
  /**
   * Rolling-shutter shear: how much more the bottom row moved than the top
   * row (px of the analysis frame, x and y), beyond what the rigid shift,
   * rotation and zoom explain. A CMOS sensor reads rows top to bottom, so
   * when the camera speeds up or slows down mid-frame the rows land in
   * different places; core/stabilize/rollingShutter.ts turns this into the
   * sensor's readout time.
   */
  shx?: number
  shy?: number
}

const BLOCK = 16
const HALF_BLOCK = BLOCK >> 1
/** Search radius at quarter resolution (±28 px of a 320-px frame, beyond the predicted shift). */
const COARSE_RADIUS = 7
const FINE_RADIUS = 1

function downsample(f: GrayFrame): GrayFrame {
  const w = f.width >> 1
  const h = f.height >> 1
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 2 * y * f.width + 2 * x
      d[y * w + x] = (f.data[i] + f.data[i + 1] + f.data[i + f.width] + f.data[i + f.width + 1]) >> 2
    }
  return { width: w, height: h, data: d }
}

/** Sum of absolute differences of the size×size block at (ax, ay) in a vs (bx, by) in b (top-left corners). */
function sad(a: GrayFrame, ax: number, ay: number, b: GrayFrame, bx: number, by: number, size: number, limit: number): number {
  let s = 0
  const aw = a.width
  const bw = b.width
  const ad = a.data
  const bd = b.data
  for (let y = 0; y < size; y++) {
    let ia = (ay + y) * aw + ax
    let ib = (by + y) * bw + bx
    for (let x = 0; x < size; x++) {
      const d = ad[ia++] - bd[ib++]
      s += d < 0 ? -d : d
    }
    if (s >= limit) return s
  }
  return s
}

/** Shi–Tomasi score (smaller eigenvalue of the structure tensor) of the block with top-left (x0, y0). */
function cornerScore(f: GrayFrame, x0: number, y0: number, size: number): number {
  let sxx = 0
  let syy = 0
  let sxy = 0
  const w = f.width
  const d = f.data
  for (let y = y0 + 1; y < y0 + size - 1; y++)
    for (let x = x0 + 1; x < x0 + size - 1; x++) {
      const i = y * w + x
      const gx = d[i + 1] - d[i - 1]
      const gy = d[i + w] - d[i - w]
      sxx += gx * gx
      syy += gy * gy
      sxy += gx * gy
    }
  const n = (size - 2) * (size - 2)
  const tr = (sxx + syy) / 2
  return (tr - Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy)) / n
}

/** Vertex offset of a parabola through (-1, a), (0, b), (1, c), clamped to ±0.5. */
function parabola(a: number, b: number, c: number): number {
  const den = a - 2 * b + c
  if (den <= 0) return 0
  return Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den)))
}

interface Match {
  /** Block centre in the previous frame and its displacement, px, origin = frame centre. */
  px: number
  py: number
  qx: number
  qy: number
}

/** Deterministic pseudo-random numbers (RANSAC must give the same answer every run). */
function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

interface Similarity {
  a: number
  b: number
  tx: number
  ty: number
}

function apply(T: Similarity, x: number, y: number): [number, number] {
  return [T.a * x - T.b * y + T.tx, T.b * x + T.a * y + T.ty]
}

/** Least-squares similarity q ≈ [a −b; b a]·p + t. */
export function fitSimilarity(m: Match[]): Similarity | null {
  const n = m.length
  if (n < 2) return null
  let mpx = 0, mpy = 0, mqx = 0, mqy = 0
  for (const k of m) {
    mpx += k.px; mpy += k.py; mqx += k.qx; mqy += k.qy
  }
  mpx /= n; mpy /= n; mqx /= n; mqy /= n
  let num1 = 0, num2 = 0, den = 0
  for (const k of m) {
    const px = k.px - mpx
    const py = k.py - mpy
    const qx = k.qx - mqx
    const qy = k.qy - mqy
    num1 += px * qx + py * qy
    num2 += px * qy - py * qx
    den += px * px + py * py
  }
  if (den < 1e-6) return { a: 1, b: 0, tx: mqx - mpx, ty: mqy - mpy }
  const a = num1 / den
  const b = num2 / den
  return { a, b, tx: mqx - (a * mpx - b * mpy), ty: mqy - (b * mpx + a * mpy) }
}

/** RANSAC over 2-point similarity hypotheses, then least squares on the largest inlier set. */
export function robustSimilarity(m: Match[], threshold = 1.0, iterations = 80): { T: Similarity; inliers: number } | null {
  if (m.length < 3) return null
  const rnd = lcg(m.length * 7919 + 17)
  const t2 = threshold * threshold
  let best: Match[] = []
  const inliersOf = (T: Similarity) => {
    const out: Match[] = []
    for (const k of m) {
      const [x, y] = apply(T, k.px, k.py)
      if ((x - k.qx) ** 2 + (y - k.qy) ** 2 <= t2) out.push(k)
    }
    return out
  }
  // Pure translation from each match is a strong hypothesis too (shake is mostly shift).
  for (let it = 0; it < iterations; it++) {
    let T: Similarity | null
    if (it % 4 === 0) {
      const k = m[Math.floor(rnd() * m.length)]
      T = { a: 1, b: 0, tx: k.qx - k.px, ty: k.qy - k.py }
    } else {
      const i = Math.floor(rnd() * m.length)
      let j = Math.floor(rnd() * (m.length - 1))
      if (j >= i) j++
      const A = m[i]
      const B = m[j]
      if ((A.px - B.px) ** 2 + (A.py - B.py) ** 2 < 400) continue
      T = fitSimilarity([A, B])
    }
    if (!T) continue
    // Reject implausible frame-to-frame zoom/rotation.
    const s = Math.hypot(T.a, T.b)
    if (s < 0.9 || s > 1.1 || Math.abs(Math.atan2(T.b, T.a)) > 0.1) continue
    const inl = inliersOf(T)
    if (inl.length > best.length) best = inl
  }
  if (best.length < 3) return null
  let T = fitSimilarity(best)!
  // One refinement round with the refit model.
  const again = inliersOf(T)
  if (again.length >= best.length) T = fitSimilarity(again)!
  return { T, inliers: Math.max(best.length, again.length) }
}

interface Affine {
  /** Displacement q − p = [a0 + a1·x + a2·y, b0 + b1·x + b2·y] (x, y about the frame centre). */
  a0: number
  a1: number
  a2: number
  b0: number
  b1: number
  b2: number
}

/** Solve the 3×3 normal equations M·c = r (symmetric M); null when singular. */
function solve3(M: number[], r: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = M
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-9) return null
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d]
  return [0, 1, 2].map((k) => (inv[k * 3] * r[0] + inv[k * 3 + 1] * r[1] + inv[k * 3 + 2] * r[2]) / det)
}

/** Least-squares affine displacement field through the matches. */
export function fitAffine(m: Match[]): Affine | null {
  if (m.length < 4) return null
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  const rx = [0, 0, 0]
  const ry = [0, 0, 0]
  for (const k of m) {
    const v = [1, k.px, k.py]
    const dx = k.qx - k.px
    const dy = k.qy - k.py
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) M[i * 3 + j] += v[i] * v[j]
      rx[i] += v[i] * dx
      ry[i] += v[i] * dy
    }
  }
  const cx = solve3(M, rx)
  const cy = solve3(M, ry)
  if (!cx || !cy) return null
  return { a0: cx[0], a1: cx[1], a2: cx[2], b0: cy[0], b1: cy[1], b2: cy[2] }
}

function affineResidual2(A: Affine, k: Match): number {
  const ex = k.px + A.a0 + A.a1 * k.px + A.a2 * k.py - k.qx
  const ey = k.py + A.b0 + A.b1 * k.px + A.b2 * k.py - k.qy
  return ex * ex + ey * ey
}

/**
 * RANSAC over 3-point affine displacement fields (plus pure translations),
 * then least squares on the inliers. Rolling shutter shears a fast-moving
 * frame, which a similarity can't express: blocks at the top and bottom fall
 * outside its inlier threshold, so heavy wobble used to fail outright.
 */
export function robustAffine(m: Match[], threshold = 1.0, iterations = 120): { A: Affine; inliers: Match[] } | null {
  if (m.length < 6) return null
  const rnd = lcg(m.length * 104729 + 7)
  const t2 = threshold * threshold
  const inliersOf = (A: Affine) => m.filter((k) => affineResidual2(A, k) <= t2)
  let best: Match[] = []
  for (let it = 0; it < iterations; it++) {
    let A: Affine | null
    if (it % 4 === 0) {
      const k = m[Math.floor(rnd() * m.length)]
      A = { a0: k.qx - k.px, a1: 0, a2: 0, b0: k.qy - k.py, b1: 0, b2: 0 }
    } else {
      const s = [m[Math.floor(rnd() * m.length)], m[Math.floor(rnd() * m.length)], m[Math.floor(rnd() * m.length)]]
      // Triangle area: the three blocks must span the frame, not lie on a line.
      const area = Math.abs((s[1].px - s[0].px) * (s[2].py - s[0].py) - (s[2].px - s[0].px) * (s[1].py - s[0].py))
      if (area < 800) continue
      A = exactAffine(s[0], s[1], s[2])
    }
    if (!A) continue
    // Implausible frame-to-frame zoom/rotation/shear.
    if (Math.abs(A.a1) > 0.1 || Math.abs(A.b2) > 0.15 || Math.abs(A.b1) > 0.1 || Math.abs(A.a2) > 0.25) continue
    const inl = inliersOf(A)
    if (inl.length > best.length) best = inl
  }
  if (best.length < 6) return null
  let A = fitAffine(best)
  if (!A) return null
  for (let round = 0; round < 2; round++) {
    const again = inliersOf(A)
    if (again.length < best.length) break
    best = again
    const B = fitAffine(best)
    if (!B) break
    A = B
  }
  // Need blocks spread over the frame for the gradients to mean anything.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const k of best) {
    minX = Math.min(minX, k.px); maxX = Math.max(maxX, k.px)
    minY = Math.min(minY, k.py); maxY = Math.max(maxY, k.py)
  }
  if (maxX - minX < 40 || maxY - minY < 40) return null
  return { A, inliers: best }
}

/** Affine field through exactly three matches. */
function exactAffine(p: Match, q: Match, r: Match): Affine | null {
  const M = [1, p.px, p.py, 1, q.px, q.py, 1, r.px, r.py]
  // Solve M·c = d for each axis via Cramer (solve3 expects symmetric normal equations; use them).
  const Mt = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) Mt[i * 3 + j] += M[k * 3 + i] * M[k * 3 + j]
  const dx = [p.qx - p.px, q.qx - q.px, r.qx - r.px]
  const dy = [p.qy - p.py, q.qy - q.py, r.qy - r.py]
  const rhs = (d: number[]) => [0, 1, 2].map((i) => M[i] * d[0] + M[3 + i] * d[1] + M[6 + i] * d[2])
  const cx = solve3(Mt, rhs(dx))
  const cy = solve3(Mt, rhs(dy))
  if (!cx || !cy) return null
  return { a0: cx[0], a1: cx[1], a2: cx[2], b0: cy[0], b1: cy[1], b2: cy[2] }
}

export interface MotionEstimatorOptions {
  /** Grid of candidate blocks (default 16 × 9). */
  cols?: number
  rows?: number
}

/** Feed frames in order; `next(frame)` returns the motion from the previous frame (zero for the first). */
export class MotionEstimator {
  private prev: GrayFrame | null = null
  private prevHalf: GrayFrame | null = null
  private prevQuarter: GrayFrame | null = null
  private curQuarter: GrayFrame | null = null
  private lastDx = 0
  private lastDy = 0
  private cols: number
  private rows: number

  constructor(opts: MotionEstimatorOptions = {}) {
    this.cols = opts.cols ?? 14
    this.rows = opts.rows ?? 8
  }

  next(f: GrayFrame): FrameMotion {
    const half = downsample(f)
    const prev = this.prev
    const prevHalf = this.prevHalf
    this.prev = f
    this.prevHalf = half
    if (!prev || !prevHalf || !this.prevQuarter || prev.width !== f.width || prev.height !== f.height) {
      this.prevQuarter = downsample(half)
      return { dx: 0, dy: 0, da: 0, ds: 0, ok: true }
    }
    this.curQuarter = null
    const m = this.estimate(prev, prevHalf, f, half)
    this.prevQuarter = this.curQuarter ?? downsample(half)
    if (m.ok) {
      this.lastDx = m.dx
      this.lastDy = m.dy
    } else {
      this.lastDx = 0
      this.lastDy = 0
    }
    return m
  }

  private estimate(prev: GrayFrame, prevHalf: GrayFrame, cur: GrayFrame, curHalf: GrayFrame): FrameMotion {
    const W = cur.width
    const H = cur.height
    const margin = 12
    const cellW = (W - 2 * margin) / this.cols
    const cellH = (H - 2 * margin) / this.rows
    // Candidate blocks: one per cell, centred, scored for texture.
    const cands: { x: number; y: number; score: number }[] = []
    let maxScore = 0
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const x = Math.round(margin + (c + 0.5) * cellW - HALF_BLOCK) & ~1
        const y = Math.round(margin + (r + 0.5) * cellH - HALF_BLOCK) & ~1
        if (x < 1 || y < 1 || x + BLOCK >= W - 1 || y + BLOCK >= H - 1) continue
        const score = cornerScore(prev, x, y, BLOCK)
        maxScore = Math.max(maxScore, score)
        cands.push({ x, y, score })
      }
    const minScore = Math.max(4, maxScore * 0.02)
    const blocks = cands.filter((b) => b.score >= minScore)
    if (blocks.length < 6) return { dx: 0, dy: 0, da: 0, ds: 0, ok: false }

    const prevQ = this.prevQuarter!
    const curQ = downsample(curHalf)
    this.curQuarter = curQ
    const predX = Math.round(this.lastDx / 4)
    const predY = Math.round(this.lastDy / 4)
    const matches: Match[] = []
    // Exhaustive-ish search of `size`-px block (top-left ax, ay) of frame a in frame b, offsets around (ox0, oy0) ±r.
    const search = (a: GrayFrame, b: GrayFrame, ax: number, ay: number, size: number, ox0: number, oy0: number, r: number) => {
      let best = Infinity
      let bx = 0
      let by = 0
      for (let oy = oy0 - r; oy <= oy0 + r; oy++) {
        const y = ay + oy
        if (y < 0 || y + size > b.height) continue
        for (let ox = ox0 - r; ox <= ox0 + r; ox++) {
          const x = ax + ox
          if (x < 0 || x + size > b.width) continue
          const s = sad(a, ax, ay, b, x, y, size, best)
          // Prefer the smaller shift on ties (flat areas).
          if (s < best || (s === best && Math.abs(ox) + Math.abs(oy) < Math.abs(bx) + Math.abs(by))) {
            best = s
            bx = ox
            by = oy
          }
        }
      }
      return { best, bx, by }
    }
    for (const b of blocks) {
      const cx = b.x + HALF_BLOCK
      const cy = b.y + HALF_BLOCK
      // Quarter resolution: 8-px block, ±COARSE_RADIUS around the predicted shift.
      const qx = Math.round(cx / 4) - 4
      const qy = Math.round(cy / 4) - 4
      if (qx < 0 || qy < 0 || qx + 8 > prevQ.width || qy + 8 > prevQ.height) continue
      const q = search(prevQ, curQ, qx, qy, 8, predX, predY, COARSE_RADIUS)
      if (!Number.isFinite(q.best)) continue
      // Half resolution: 8-px block, ±1.
      const hx = Math.round(cx / 2) - 4
      const hy = Math.round(cy / 2) - 4
      if (hx < 0 || hy < 0 || hx + 8 > prevHalf.width || hy + 8 > prevHalf.height) continue
      const h = search(prevHalf, curHalf, hx, hy, 8, 2 * q.bx, 2 * q.by, 1)
      if (!Number.isFinite(h.best)) continue
      // Full resolution: 16-px block, ±FINE_RADIUS, then sub-pixel.
      const costs = new Map<number, number>()
      const cost = (ox: number, oy: number): number | undefined => {
        const key = oy * 4096 + ox
        let c = costs.get(key)
        if (c === undefined) {
          const x = b.x + ox
          const y = b.y + oy
          if (x < 0 || y < 0 || x + BLOCK > W || y + BLOCK > H) return undefined
          c = sad(prev, b.x, b.y, cur, x, y, BLOCK, Infinity)
          costs.set(key, c)
        }
        return c
      }
      let fbest = Infinity
      let fx = 0
      let fy = 0
      for (let oy = 2 * h.by - FINE_RADIUS; oy <= 2 * h.by + FINE_RADIUS; oy++)
        for (let ox = 2 * h.bx - FINE_RADIUS; ox <= 2 * h.bx + FINE_RADIUS; ox++) {
          const c = cost(ox, oy)
          if (c !== undefined && c < fbest) {
            fbest = c
            fx = ox
            fy = oy
          }
        }
      if (!Number.isFinite(fbest)) continue
      // Mean abs difference per pixel too high → occluded / changed; skip.
      if (fbest / (BLOCK * BLOCK) > 24) continue
      const l = cost(fx - 1, fy)
      const r = cost(fx + 1, fy)
      const u = cost(fx, fy - 1)
      const d = cost(fx, fy + 1)
      const sx = l != null && r != null ? parabola(l, fbest, r) : 0
      const sy = u != null && d != null ? parabola(u, fbest, d) : 0
      const px = cx - W / 2
      const py = cy - H / 2
      matches.push({ px, py, qx: px + fx + sx, qy: py + fy + sy })
    }
    const enough = Math.max(5, matches.length * 0.25)
    const fit = robustSimilarity(matches, 1.0)
    const aff = robustAffine(matches, 1.0)
    const rigidOk = !!fit && fit.inliers >= enough
    const affOk = !!aff && aff.inliers.length >= enough && (!rigidOk || aff.inliers.length >= fit!.inliers)
    if (!affOk) {
      if (!rigidOk) return { dx: 0, dy: 0, da: 0, ds: 0, ok: false }
      const { T } = fit!
      return { dx: T.tx, dy: T.ty, da: Math.atan2(T.b, T.a), ds: Math.log(Math.hypot(T.a, T.b)), ok: true, shx: 0, shy: 0 }
    }
    const A = aff!.A
    // Split the affine field into rigid motion and rolling-shutter shear:
    //   rotation θ shows as dy/dx = θ (and dx/dy = −θ), zoom as dx/dx = dy/dy = s;
    //   rolling shutter only adds a dx/dy (horizontal motion) and dy/dy (vertical) gradient.
    // So rotation and zoom come from the gradients the shutter leaves alone.
    const da = Math.atan(A.b1)
    const ds = Math.log1p(A.a1)
    return { dx: A.a0, dy: A.b0, da, ds, ok: true, shx: (A.a2 + A.b1) * H, shy: (A.b2 - A.a1) * H }
  }
}
