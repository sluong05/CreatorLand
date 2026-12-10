/**
 * Single-region motion tracker for grayscale frames (no DOM, no Node).
 *
 * Template matching with zero-mean normalized cross-correlation (NCC):
 *  - constant-velocity prediction centres the search window, so fast objects
 *    (a ball, a running player) stay inside it;
 *  - coarse-to-fine: an exhaustive search on 2× downsampled frames, refined
 *    at full resolution within ±2 px, then sub-pixel by parabola fitting;
 *  - scale: 0.95/1/1.05 templates are compared at the refined position;
 *  - rotation (KF-020): the frame patch at the refined position is sampled at
 *    trial angles around the predicted one (hill climb + parabola fit); the
 *    template is kept in the target's own orientation, so the angle is
 *    cumulative (unwrapped) from the first frame;
 *  - the template adapts slowly when the match is confident and is anchored
 *    to the first appearance to avoid drift;
 *  - when confidence collapses the target is marked "lost" and the tracker
 *    widens its search window on the next frames.
 */

export interface GrayFrame {
  width: number
  height: number
  /** Row-major luma, one byte per pixel. */
  data: Uint8Array
}

export interface Box {
  /** Centre and size in pixels. */
  x: number
  y: number
  w: number
  h: number
}

export interface TrackStep extends Box {
  confidence: number
  /** Cumulative rotation since the first frame, degrees (clockwise on screen). */
  angle: number
}

export interface TrackerOptions {
  /** Search radius as a multiple of the region's larger side (default 1.2). */
  searchScale?: number
  /** Minimum search radius in px (default 16). */
  minSearch?: number
  /** Template learning rate when confident (default 0.12). */
  learnRate?: number
  /** Try scale changes (default true). */
  scale?: boolean
  /** Estimate in-plane rotation (default true). */
  rotation?: boolean
}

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

/**
 * Bilinear sample of a w×h patch centred at (cx, cy), scaled by s and rotated
 * by `rot` radians (clockwise on screen), into a Float32 template.
 */
function samplePatch(f: GrayFrame, cx: number, cy: number, w: number, h: number, s = 1, rot = 0): Float32Array {
  const out = new Float32Array(w * h)
  const W = f.width
  const H = f.height
  const cs = Math.cos(rot) * s
  const sn = Math.sin(rot) * s
  for (let j = 0; j < h; j++) {
    const oy = j - (h - 1) / 2
    for (let i = 0; i < w; i++) {
      const ox = i - (w - 1) / 2
      const sx = cx + ox * cs - oy * sn
      const sy = cy + ox * sn + oy * cs
      const y0 = Math.max(0, Math.min(H - 1, Math.floor(sy)))
      const y1 = Math.min(H - 1, y0 + 1)
      const fy = Math.max(0, Math.min(1, sy - y0))
      const x0 = Math.max(0, Math.min(W - 1, Math.floor(sx)))
      const x1 = Math.min(W - 1, x0 + 1)
      const fx = Math.max(0, Math.min(1, sx - x0))
      const a = f.data[y0 * W + x0] * (1 - fx) + f.data[y0 * W + x1] * fx
      const b = f.data[y1 * W + x0] * (1 - fx) + f.data[y1 * W + x1] * fx
      out[j * w + i] = a * (1 - fy) + b * fy
    }
  }
  return out
}

/** Zero-mean template with its norm; NCC = Σ t·p / (‖t‖·‖p−mean‖). */
interface Template {
  w: number
  h: number
  data: Float32Array
  norm: number
}

function makeTemplate(raw: Float32Array, w: number, h: number): Template {
  let mean = 0
  for (const v of raw) mean += v
  mean /= raw.length
  const data = new Float32Array(raw.length)
  let n = 0
  for (let i = 0; i < raw.length; i++) {
    data[i] = raw[i] - mean
    n += data[i] * data[i]
  }
  return { w, h, data, norm: Math.sqrt(n) }
}

/** NCC of template at integer top-left (x, y) of frame. Out-of-bounds → -1. */
function nccAt(f: GrayFrame, t: Template, x: number, y: number): number {
  if (x < 0 || y < 0 || x + t.w > f.width || y + t.h > f.height) return -1
  const W = f.width
  let s = 0
  let ss = 0
  let st = 0
  for (let j = 0; j < t.h; j++) {
    const row = (y + j) * W + x
    const trow = j * t.w
    for (let i = 0; i < t.w; i++) {
      const p = f.data[row + i]
      s += p
      ss += p * p
      st += p * t.data[trow + i]
    }
  }
  const n = t.w * t.h
  const varP = ss - (s * s) / n
  if (varP <= 1e-6 || t.norm <= 1e-6) return 0
  // Σ t·(p − mean_p) = Σ t·p since Σ t = 0.
  return st / (t.norm * Math.sqrt(varP))
}

/** NCC of a zero-mean template against a same-size raw patch. */
function nccPatch(t: Template, p: Float32Array): number {
  let s = 0
  let ss = 0
  let st = 0
  for (let i = 0; i < p.length; i++) {
    const v = p[i]
    s += v
    ss += v * v
    st += v * t.data[i]
  }
  const varP = ss - (s * s) / p.length
  if (varP <= 1e-6 || t.norm <= 1e-6) return 0
  return st / (t.norm * Math.sqrt(varP))
}

function parabolaOffset(a: number, b: number, c: number): number {
  const den = a - 2 * b + c
  if (den >= 0) return 0
  return Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den))
}

export class RegionTracker {
  private box: Box
  private vx = 0
  private vy = 0
  /** Cumulative rotation (radians) and its per-frame velocity. */
  private angle = 0
  private va = 0
  private tpl: Float32Array
  private readonly first: Float32Array
  private readonly tw: number
  private readonly th: number
  private lostFrames = 0
  /** Running average of match quality while tracking well. */
  private avgConf = 0.9
  private readonly opts: Required<TrackerOptions>

  constructor(frame: GrayFrame, region: Box, opts: TrackerOptions = {}) {
    this.opts = { searchScale: 1.2, minSearch: 16, learnRate: 0.12, scale: true, rotation: true, ...opts }
    // Template is stored at a fixed size (even, ≥ 8 px), sampled from the region.
    this.tw = Math.max(8, Math.round(region.w) & ~1)
    this.th = Math.max(8, Math.round(region.h) & ~1)
    this.box = { ...region }
    this.tpl = samplePatch(frame, region.x, region.y, this.tw, this.th, region.w / this.tw)
    this.first = this.tpl.slice()
  }

  get current(): Box {
    return { ...this.box }
  }

  /** Track into the next frame. */
  update(frame: GrayFrame): TrackStep {
    const o = this.opts
    const s = this.box.w / this.tw // current scale of the region relative to the template
    const predX = this.box.x + this.vx
    const predY = this.box.y + this.vy
    const widen = this.lostFrames > 0 ? 2.5 : 1
    const radius = Math.max(o.minSearch, Math.max(this.box.w, this.box.h) * o.searchScale) * widen

    // Template at the current scale, in frame pixels.
    const bw = Math.max(4, Math.round(this.box.w))
    const bh = Math.max(4, Math.round(this.box.h))
    const tplImg: GrayFrame = { width: this.tw, height: this.th, data: Uint8Array.from(this.tpl, (v) => Math.max(0, Math.min(255, Math.round(v)))) }
    // Position search uses the template turned to the predicted angle (frame → template is the inverse rotation).
    const predA = o.rotation ? this.angle + this.va : 0
    const atScale = samplePatch(tplImg, (this.tw - 1) / 2, (this.th - 1) / 2, bw, bh, 1 / s, -predA)

    // --- Coarse search on half-resolution frames.
    const small = downsample(frame)
    const cw = Math.max(4, bw >> 1)
    const ch = Math.max(4, bh >> 1)
    const tplSmall = makeTemplate(
      samplePatch({ width: bw, height: bh, data: Uint8Array.from(atScale, (v) => Math.max(0, Math.min(255, Math.round(v)))) }, (bw - 1) / 2, (bh - 1) / 2, cw, ch, bw / cw),
      cw,
      ch
    )
    const r2 = Math.ceil(radius / 2)
    const pcx = predX / 2
    const pcy = predY / 2
    let best = -2
    let bx = Math.round(pcx - cw / 2)
    let by = Math.round(pcy - ch / 2)
    const step = r2 > 40 ? 2 : 1
    for (let dy = -r2; dy <= r2; dy += step)
      for (let dx = -r2; dx <= r2; dx += step) {
        const x = Math.round(pcx - cw / 2 + dx)
        const y = Math.round(pcy - ch / 2 + dy)
        const v = nccAt(small, tplSmall, x, y)
        if (v > best) {
          best = v
          bx = x
          by = y
        }
      }

    // --- Refine at full resolution (±2·step px) with sub-pixel peak.
    const tplFull = makeTemplate(atScale, bw, bh)
    let fx = bx * 2
    let fy = by * 2
    let fbest = -2
    const rr = 2 * step + 1
    for (let dy = -rr; dy <= rr; dy++)
      for (let dx = -rr; dx <= rr; dx++) {
        const v = nccAt(frame, tplFull, bx * 2 + dx, by * 2 + dy)
        if (v > fbest) {
          fbest = v
          fx = bx * 2 + dx
          fy = by * 2 + dy
        }
      }
    const subX = parabolaOffset(nccAt(frame, tplFull, fx - 1, fy), fbest, nccAt(frame, tplFull, fx + 1, fy))
    const subY = parabolaOffset(nccAt(frame, tplFull, fx, fy - 1), fbest, nccAt(frame, tplFull, fx, fy + 1))
    let cx = fx + subX + (bw - 1) / 2
    let cy = fy + subY + (bh - 1) / 2
    let newW = this.box.w
    let newH = this.box.h

    // --- Scale.
    if (o.scale && fbest > 0.5) {
      let bestS = 1
      let bestV = fbest
      for (const k of [0.95, 1.05]) {
        const sw = Math.max(4, Math.round(bw * k))
        const sh = Math.max(4, Math.round(bh * k))
        const t = makeTemplate(samplePatch(tplImg, (this.tw - 1) / 2, (this.th - 1) / 2, sw, sh, 1 / (s * k), -predA), sw, sh)
        const v = nccAt(frame, t, Math.round(cx - (sw - 1) / 2), Math.round(cy - (sh - 1) / 2))
        if (v > bestV + 0.01) {
          bestV = v
          bestS = k
        }
      }
      newW *= bestS
      newH *= bestS
      fbest = bestV
    }

    // --- Rotation: the frame patch sampled at trial angles, compared with the template.
    let newA = predA
    if (o.rotation && fbest > 0.5) {
      const tpl = makeTemplate(this.tpl, this.tw, this.th)
      const sc = newW / this.tw
      const at = (x: number, y: number, a: number) => nccPatch(tpl, samplePatch(frame, x, y, this.tw, this.th, sc, a))
      const D = Math.PI / 180
      const climb = (a: number, v: number, steps: number[]): [number, number] => {
        for (const step of steps) {
          for (let moved = true, n = 0; moved && n < 6; n++) {
            moved = false
            for (const d of [-step, step]) {
              const w = at(cx, cy, a + d)
              if (w > v + 1e-4) {
                v = w
                a += d
                moved = true
                break
              }
            }
          }
        }
        return [a, v]
      }
      let [a, v] = climb(predA, at(cx, cy, predA), [6 * D, 3 * D, 1.5 * D, 0.75 * D])
      if (Math.abs(a) > 2 * D) {
        // A turned target no longer fills the axis-aligned search window (a bar at 60° shows only
        // its uniform middle), so the position is ambiguous there: re-match in the target's own
        // frame around the found point (coarse grid, then ±2 px, then sub-pixel).
        const R = Math.max(4, Math.round(0.3 * Math.max(bw, bh)))
        let bxo = 0
        let byo = 0
        let bv = v
        for (const [range, st] of [[R, 3], [2, 1]] as const) {
          const ox = bxo
          const oy = byo
          for (let dy = -range; dy <= range; dy += st)
            for (let dx = -range; dx <= range; dx += st) {
              if ((dx === 0 && dy === 0) || Math.hypot(dx, dy) > range * 1.42) continue
              const w = at(cx + ox + dx, cy + oy + dy, a)
              if (w > bv + 1e-4) {
                bv = w
                bxo = ox + dx
                byo = oy + dy
              }
            }
        }
        bxo += parabolaOffset(at(cx + bxo - 1, cy + byo, a), bv, at(cx + bxo + 1, cy + byo, a))
        byo += parabolaOffset(at(cx + bxo, cy + byo - 1, a), bv, at(cx + bxo, cy + byo + 1, a))
        cx += bxo
        cy += byo
        ;[a, v] = climb(a, at(cx, cy, a), [1.5 * D, 0.75 * D])
      }
      const h = 0.75 * D
      a += parabolaOffset(at(cx, cy, a - h), v, at(cx, cy, a + h)) * h
      // Rotationally symmetric targets match equally at every angle: only turn on a clear gain.
      if (v > at(cx, cy, predA) + 0.005) newA = a
      fbest = Math.max(fbest, v)
    }

    const confidence = Math.max(0, Math.min(1, fbest))
    // Lost when the match is weak in absolute terms, or much worse than usual
    // AND far from where the motion says the target should be. A dip in
    // quality right on the predicted path (busy background, blur, codec
    // noise) is still the target, so keep following it.
    const jump = Math.hypot(cx - predX, cy - predY)
    const dipped = confidence < 0.7 * this.avgConf
    const lost = confidence < 0.4 || (dipped && jump > Math.max(2, 0.25 * Math.max(this.box.w, this.box.h)))
    if (!lost && !dipped) this.avgConf = 0.9 * this.avgConf + 0.1 * confidence
    if (lost) {
      // Lost: hold the prediction (keep moving with the last velocity, damped).
      this.lostFrames++
      cx = predX
      cy = predY
      this.vx *= 0.95
      this.vy *= 0.95
      this.va *= 0.9
      this.angle += this.va
    } else {
      this.lostFrames = 0
      const nvx = cx - this.box.x
      const nvy = cy - this.box.y
      this.vx = 0.6 * nvx + 0.4 * this.vx
      this.vy = 0.6 * nvy + 0.4 * this.vy
      this.va = 0.6 * (newA - this.angle) + 0.4 * this.va
      this.angle = newA
    }
    cx = Math.max(0, Math.min(frame.width - 1, cx))
    cy = Math.max(0, Math.min(frame.height - 1, cy))
    this.box = { x: cx, y: cy, w: newW, h: newH }

    // --- Template update (anchored to the first appearance).
    if (!lost && confidence > 0.75) {
      const patch = samplePatch(frame, cx, cy, this.tw, this.th, newW / this.tw, this.angle)
      const lr = o.learnRate
      for (let i = 0; i < this.tpl.length; i++) this.tpl[i] = (1 - lr) * this.tpl[i] + lr * (0.7 * patch[i] + 0.3 * this.first[i])
    }
    // Report a lost frame's confidence scaled down so callers can tell it apart.
    return { ...this.box, confidence: lost ? confidence * 0.5 : confidence, angle: (this.angle * 180) / Math.PI }
  }
}
