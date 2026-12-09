/**
 * Person tracker for the one-click follow-cam (no DOM, no Node).
 *
 * The plain template tracker (tracker.ts) follows rigid, textured things well
 * but loses a running player: legs and arms change the shape every frame and
 * the template slides onto whatever dark patch looks similar (another player,
 * a window). This tracker models the player the way a human operator does:
 *
 *  - WHAT they look like: a colour histogram of the player against a
 *    histogram of their surroundings, giving every pixel a probability of
 *    belonging to the player (kit colours separate them from the court, the
 *    other player and ball kids). Shape-free, so running doesn't matter.
 *  - THAT they move: the court is filmed from a tripod, so a background plate
 *    (per-pixel median of frames spread over the clip) separates people from
 *    the court. Disabled per frame when too much of the image differs (the
 *    camera moved), then colour alone decides.
 *  - WHERE they can be: a constant-velocity prediction with a Gaussian prior,
 *    so a similar-looking person crossing far from the prediction can't steal
 *    the track; when the player is hidden the box coasts and the search
 *    widens until they reappear.
 *
 * Frames are packed RGB (3 bytes per pixel), usually ≤ 480 px wide.
 */

export interface RgbFrame {
  width: number
  height: number
  /** Packed RGB, row-major, 3 bytes per pixel. */
  data: Uint8Array
}

export interface PlayerBox {
  /** Centre and size in pixels. */
  x: number
  y: number
  w: number
  h: number
}

export interface PlayerStep extends PlayerBox {
  /** 0..1, how sure the tracker is that the box is on the player. */
  confidence: number
  /** True while the player is hidden or unclear and the box is coasting. */
  lost: boolean
}

const BINS = 8 // per channel
const NB = BINS * BINS * BINS
const binOf = (r: number, g: number, b: number) => ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)

// ---------------------------------------------------------------------------
// Background plate
// ---------------------------------------------------------------------------

/** Per-pixel, per-channel median of the given frames (all the same size). */
export function medianBackground(frames: readonly RgbFrame[]): RgbFrame | null {
  if (!frames.length) return null
  const { width, height } = frames[0]
  const n = frames.length
  const out = new Uint8Array(width * height * 3)
  const vals = new Uint8Array(n)
  const hist = new Uint16Array(256)
  const half = n >> 1
  for (let i = 0; i < out.length; i++) {
    if (n <= 15) {
      for (let k = 0; k < n; k++) vals[k] = frames[k].data[i]
      const s = vals.subarray(0, n).sort()
      out[i] = s[half]
    } else {
      hist.fill(0)
      for (let k = 0; k < n; k++) hist[frames[k].data[i]]++
      let acc = 0
      let v = 0
      for (; v < 256; v++) {
        acc += hist[v]
        if (acc > half) break
      }
      out[i] = v
    }
  }
  return { width, height, data: out }
}

/**
 * Foreground mask (1 = differs from the background plate), or null when the
 * plate can't be trusted for this frame (camera moved, lighting changed).
 */
export function foregroundMask(frame: RgbFrame, bg: RgbFrame | null): Uint8Array | null {
  if (!bg || bg.width !== frame.width || bg.height !== frame.height) return null
  const n = frame.width * frame.height
  const diff = new Uint8Array(n)
  const hist = new Uint32Array(256)
  const f = frame.data
  const b = bg.data
  for (let i = 0, j = 0; i < n; i++, j += 3) {
    const d = Math.max(Math.abs(f[j] - b[j]), Math.abs(f[j + 1] - b[j + 1]), Math.abs(f[j + 2] - b[j + 2]))
    diff[i] = d
    hist[d]++
  }
  // Noise level from the median difference (most of a court is background).
  let acc = 0
  let med = 0
  for (; med < 256; med++) {
    acc += hist[med]
    if (acc > n / 2) break
  }
  const thr = Math.max(22, 3 * med + 10)
  let count = 0
  const mask = new Uint8Array(n)
  for (let i = 0; i < n; i++)
    if (diff[i] > thr) {
      mask[i] = 1
      count++
    }
  // A tripod shot has a few people moving; a pan or zoom lights up everything.
  if (med > 30 || count > n * 0.3) return null
  return mask
}

// ---------------------------------------------------------------------------
// Picking the player from a click
// ---------------------------------------------------------------------------

/** Box for a click when no person outline can be found: taller near the camera (bottom of frame). */
export function defaultPlayerBox(width: number, height: number, x: number, y: number): PlayerBox {
  const h = height * (0.1 + 0.2 * Math.min(1, Math.max(0, y / height)))
  return { x, y, w: h * 0.45, h }
}

/**
 * Find the person under (or nearest to) a click: the connected foreground
 * blob around it. Falls back to a person-sized box centred on the click.
 * Returns pixels in the frame's space.
 */
export function boxFromClick(frame: RgbFrame, bg: RgbFrame | null, x: number, y: number): { box: PlayerBox; found: boolean } {
  const W = frame.width
  const H = frame.height
  const fallback = { box: defaultPlayerBox(W, H, x, y), found: false }
  const mask = foregroundMask(frame, bg)
  if (!mask) return fallback
  // Close small gaps (thin limbs, net cord) with a 1-px dilation.
  const m = new Uint8Array(W * H)
  for (let j = 1; j < H - 1; j++)
    for (let i = 1; i < W - 1; i++) {
      const k = j * W + i
      if (mask[k] || mask[k - 1] || mask[k + 1] || mask[k - W] || mask[k + W]) m[k] = 1
    }
  // Seed: the foreground pixel nearest the click, within a person-ish radius.
  const rad = Math.round(Math.max(6, H * 0.06))
  let seed = -1
  let bestD = Infinity
  const cx = Math.round(x)
  const cy = Math.round(y)
  for (let j = Math.max(0, cy - rad); j <= Math.min(H - 1, cy + rad); j++)
    for (let i = Math.max(0, cx - rad); i <= Math.min(W - 1, cx + rad); i++) {
      if (!m[j * W + i]) continue
      const d = (i - cx) ** 2 + (j - cy) ** 2
      if (d < bestD) {
        bestD = d
        seed = j * W + i
      }
    }
  if (seed < 0) return fallback
  // Flood fill, bounded so a crowd or a moving banner can't run away.
  const maxPix = W * H * 0.08
  const seen = new Uint8Array(W * H)
  const stack = [seed]
  seen[seed] = 1
  let x0 = W
  let y0 = H
  let x1 = 0
  let y1 = 0
  let count = 0
  while (stack.length && count <= maxPix) {
    const k = stack.pop()!
    count++
    const i = k % W
    const j = (k - i) / W
    if (i < x0) x0 = i
    if (i > x1) x1 = i
    if (j < y0) y0 = j
    if (j > y1) y1 = j
    for (const nk of [k - 1, k + 1, k - W, k + W]) {
      if (nk < 0 || nk >= W * H || seen[nk] || !m[nk]) continue
      if ((nk === k - 1 && i === 0) || (nk === k + 1 && i === W - 1)) continue
      seen[nk] = 1
      stack.push(nk)
    }
  }
  const bw = x1 - x0 + 1
  const bh = y1 - y0 + 1
  // Plausible single person: not a speck, not half the frame, taller than wide-ish.
  if (count > maxPix || count < 12 || bh < H * 0.025 || bh > H * 0.7 || bw > W * 0.25 || bw > bh * 2.2) return fallback
  return { box: { x: (x0 + x1 + 1) / 2, y: (y0 + y1 + 1) / 2, w: Math.max(6, bw), h: Math.max(10, bh) }, found: true }
}

// ---------------------------------------------------------------------------
// Tracker
// ---------------------------------------------------------------------------

/** Summed-area table of a W×H float map (size (W+1)×(H+1)). */
function integral(map: Float32Array, W: number, H: number): Float64Array {
  const S = new Float64Array((W + 1) * (H + 1))
  for (let j = 0; j < H; j++) {
    let row = 0
    for (let i = 0; i < W; i++) {
      row += map[j * W + i]
      S[(j + 1) * (W + 1) + i + 1] = S[j * (W + 1) + i + 1] + row
    }
  }
  return S
}

function boxSum(S: Float64Array, W: number, H: number, x0: number, y0: number, x1: number, y1: number): { sum: number; area: number } {
  // [x0, x1) × [y0, y1), clipped.
  x0 = Math.max(0, Math.min(W, Math.round(x0)))
  x1 = Math.max(0, Math.min(W, Math.round(x1)))
  y0 = Math.max(0, Math.min(H, Math.round(y0)))
  y1 = Math.max(0, Math.min(H, Math.round(y1)))
  if (x1 <= x0 || y1 <= y0) return { sum: 0, area: 0 }
  const w = W + 1
  return { sum: S[y1 * w + x1] - S[y0 * w + x1] - S[y1 * w + x0] + S[y0 * w + x0], area: (x1 - x0) * (y1 - y0) }
}

export interface PlayerTrackerOptions {
  /** Background plate (median of frames); null = colour only. */
  background?: RgbFrame | null
  /** Analysis frame rate (sets how far a player can move per frame). Default 30. */
  fps?: number
}


export class PlayerTracker {
  private box: PlayerBox
  private vx = 0
  private vy = 0
  private readonly bg: RgbFrame | null
  /** Normalized colour histograms of the player's upper and lower half (kit top vs shorts/legs), and of their surroundings. */
  private obj: [Float32Array, Float32Array]
  private readonly firstObj: [Float32Array, Float32Array]
  private surround: Float32Array
  private readonly firstSurround: Float32Array
  private lik: [Float32Array, Float32Array] = [new Float32Array(NB), new Float32Array(NB)]
  private lostFrames = 0
  private refScore = 0
  private readonly baseW: number
  private readonly baseH: number
  private frames = 0
  private readonly fps: number
  /** Similarity of the picked box to the model built from it (≈1; the scale for confidence). */
  private readonly refSim: number

  constructor(frame: RgbFrame, region: PlayerBox, opts: PlayerTrackerOptions = {}) {
    this.bg = opts.background ?? null
    this.fps = Math.max(1, opts.fps ?? 30)
    this.box = { ...region }
    this.baseW = region.w
    this.baseH = region.h
    const fg = foregroundMask(frame, this.bg)
    this.obj = [this.objectHist(frame, this.box, fg, 0), this.objectHist(frame, this.box, fg, 1)]
    this.firstObj = [this.obj[0].slice(), this.obj[1].slice()]
    this.surround = this.surroundHist(frame, this.box)
    this.firstSurround = this.surround.slice()
    this.updateLikelihood()
    // Reference score: how "player-like" the picked box itself is.
    const maps = this.probMaps(frame, fg)
    this.refScore = Math.max(0.05, this.scoreAt(maps, frame.width, frame.height, this.box.x, this.box.y, this.box.w, this.box.h))
    this.refSim = Math.max(0.6, this.similarity(frame, this.box, fg))
  }

  get current(): PlayerBox {
    return { ...this.box }
  }

  /** Colour histogram of the box's upper (part 0) or lower (part 1) half, centre-weighted, favouring foreground pixels. */
  private objectHist(f: RgbFrame, b: PlayerBox, fg: Uint8Array | null, part: 0 | 1): Float32Array {
    const h = new Float32Array(NB)
    const W = f.width
    const x0 = Math.max(0, Math.round(b.x - b.w * 0.4))
    const x1 = Math.min(W, Math.round(b.x + b.w * 0.4))
    const y0 = Math.max(0, Math.round(part === 0 ? b.y - b.h * 0.45 : b.y))
    const y1 = Math.min(f.height, Math.round(part === 0 ? b.y : b.y + b.h * 0.45))
    let tot = 0
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const k = j * W + i
        const dx = (i - b.x) / (b.w * 0.5)
        const dy = (j - b.y) / (b.h * 0.5)
        let wgt = Math.max(0.2, 1 - 0.4 * dx * dx - 0.2 * dy * dy)
        if (fg) wgt *= fg[k] ? 1 : 0.15
        const p = k * 3
        h[binOf(f.data[p], f.data[p + 1], f.data[p + 2])] += wgt
        tot += wgt
      }
    if (tot > 0) for (let i = 0; i < NB; i++) h[i] /= tot
    return h
  }

  /** Colour histogram of a ring around the box (court, lines, nearby people). */
  private surroundHist(f: RgbFrame, b: PlayerBox): Float32Array {
    const h = new Float32Array(NB)
    const W = f.width
    const ox = b.w * 1.6
    const oy = b.h * 0.9
    const x0 = Math.max(0, Math.round(b.x - b.w / 2 - ox))
    const x1 = Math.min(W, Math.round(b.x + b.w / 2 + ox))
    const y0 = Math.max(0, Math.round(b.y - b.h / 2 - oy))
    const y1 = Math.min(f.height, Math.round(b.y + b.h / 2 + oy))
    let tot = 0
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        if (Math.abs(i - b.x) < b.w * 0.55 && Math.abs(j - b.y) < b.h * 0.55) continue
        const p = (j * W + i) * 3
        h[binOf(f.data[p], f.data[p + 1], f.data[p + 2])]++
        tot++
      }
    if (tot > 0) for (let i = 0; i < NB; i++) h[i] /= tot
    return h
  }

  private updateLikelihood(): void {
    for (const part of [0, 1] as const)
      for (let i = 0; i < NB; i++) {
        const o = this.obj[part][i]
        const s = this.surround[i]
        this.lik[part][i] = o > 0 ? o / (o + 1.2 * s + 0.002) : 0
      }
  }

  /** Per-pixel "upper half" and "lower half" player probability over the frame, as integral images. */
  private probMaps(f: RgbFrame, fg: Uint8Array | null): [Float64Array, Float64Array] {
    const W = f.width
    const H = f.height
    const top = new Float32Array(W * H)
    const bot = new Float32Array(W * H)
    const d = f.data
    const [lt, lb] = this.lik
    for (let k = 0, p = 0; k < W * H; k++, p += 3) {
      const bin = binOf(d[p], d[p + 1], d[p + 2])
      const m = fg ? (fg[k] ? 1 : 0.2) : 1
      top[k] = lt[bin] * m
      bot[k] = lb[bin] * m
    }
    return [integral(top, W, H), integral(bot, W, H)]
  }

  /**
   * Box "player-ness": for each half, mean probability inside minus part of
   * the ring around it (localises the box). Halves must both match, so a
   * person with the same top but different shorts scores lower.
   */
  private scoreAt(S: readonly [Float64Array, Float64Array], W: number, H: number, x: number, y: number, w: number, h: number): number {
    const half = (Si: Float64Array, ya: number, yb: number) => {
      const inner = boxSum(Si, W, H, x - w / 2, ya, x + w / 2, yb)
      if (inner.area < 2) return 0
      const ow = w * 0.35
      const oh = h * 0.1
      const outer = boxSum(Si, W, H, x - w / 2 - ow, ya - oh, x + w / 2 + ow, yb + oh)
      const ringArea = outer.area - inner.area
      const ring = ringArea > 0 ? (outer.sum - inner.sum) / ringArea : 0
      // Boxes partly outside the frame lose the missing part.
      return (inner.sum / inner.area - 0.5 * ring) * Math.min(1, inner.area / ((w * (yb - ya)) || 1))
    }
    const a = half(S[0], y - h / 2, y)
    const b = half(S[1], y, y + h / 2)
    if (a <= 0 || b <= 0) return Math.max(0, a + b) * 0.25
    // Geometric mean rewards matching both halves.
    return 2 * Math.sqrt(a * b)
  }

  /** Bhattacharyya similarity (0..1) of the box's two halves to the player model. */
  private similarity(frame: RgbFrame, box: PlayerBox, fg: Uint8Array | null): number {
    let prod = 1
    for (const part of [0, 1] as const) {
      const h = this.objectHist(frame, box, fg, part)
      const o = this.obj[part]
      let bc = 0
      for (let i = 0; i < NB; i++) if (h[i] > 0 && o[i] > 0) bc += Math.sqrt(h[i] * o[i])
      prod *= bc
    }
    return Math.sqrt(prod)
  }

  update(frame: RgbFrame): PlayerStep {
    this.frames++
    const W = frame.width
    const H = frame.height
    const fg = foregroundMask(frame, this.bg)
    const S = this.probMaps(frame, fg)
    const b = this.box
    const px = b.x + this.vx
    const py = b.y + this.vy
    const size = Math.max(b.w, b.h * 0.5)
    const speed = Math.hypot(this.vx, this.vy)
    // How far a person can plausibly get from the prediction in one frame
    // (accelerating from a standstill to a sprint ~ a few body heights per
    // second). While hidden the reachable area grows every frame.
    const lostK = Math.min(this.lostFrames, 30)
    const reach = (b.h * (0.08 + 2.5 / this.fps) + 0.5 * speed) * (1 + 0.6 * lostK)
    const radius = Math.min(Math.max(W, H), reach)
    const sigma = (0.6 * size + speed) * (1 + 0.3 * lostK)
    const step = radius > 60 ? 2 : 1

    // Candidate positions: local bests of colour score × motion prior.
    const cands: { x: number; y: number; s: number; total: number }[] = []
    for (let dy = -radius; dy <= radius; dy += step)
      for (let dx = -radius; dx <= radius; dx += step) {
        if (dx * dx + dy * dy > radius * radius) continue
        const x = px + dx
        const y = py + dy
        if (x < 0 || y < 0 || x >= W || y >= H) continue
        const s = this.scoreAt(S, W, H, x, y, b.w, b.h)
        if (s <= 0) continue
        const prior = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))
        cands.push({ x, y, s, total: s * (0.3 + 0.7 * prior) })
      }
    cands.sort((a, c) => c.total - a.total)
    const picks: typeof cands = []
    const minSep = 0.5 * b.w
    for (const c of cands) {
      if (picks.length >= 5) break
      if (picks.every((p) => Math.abs(p.x - c.x) > minSep || Math.abs(p.y - c.y) > minSep * 1.5)) picks.push(c)
    }
    // Re-rank by how much each candidate actually looks like the player
    // (both halves: a ball kid in a similar shirt but different shorts loses).
    let bx = px
    let by = py
    let bScore = 0
    let bSim = 0
    let best = -Infinity
    for (const c of picks) {
      const sim = this.similarity(frame, { x: c.x, y: c.y, w: b.w, h: b.h }, fg)
      const total = c.total * sim ** 4
      if (total > best) {
        best = total
        bx = c.x
        by = c.y
        bScore = c.s
        bSim = sim
      }
    }
    // Refine around the best position at 1 px.
    if (step > 1 && picks.length) {
      let rb = -Infinity
      let rx = bx
      let ry = by
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const sc = this.scoreAt(S, W, H, bx + dx, by + dy, b.w, b.h)
          if (sc > rb) {
            rb = sc
            rx = bx + dx
            ry = by + dy
          }
        }
      bx = rx
      by = ry
      bScore = rb
    }

    // Size: players get bigger/smaller as they move up and down the court.
    let nw = b.w
    let nh = b.h
    if (bScore > 0) {
      let bestS = bScore
      for (const k of [0.95, 1.05]) {
        const w = b.w * k
        const h = b.h * k
        if (h < this.baseH * 0.5 || h > this.baseH * 2) continue
        const sc = this.scoreAt(S, W, H, bx, by, w, h)
        if (sc > bestS * 1.04) {
          bestS = sc
          nw = w
          nh = h
        }
      }
    }

    // Confidence: appearance match, scaled to how well the pick itself matched.
    const confidence = Math.max(0, Math.min(1, (bSim - 0.45) / Math.max(0.05, this.refSim - 0.45))) * Math.min(1, (2 * bScore) / this.refScore)
    // Re-acquiring after a loss needs a clearer match than keeping a track.
    const lost = !picks.length || confidence < (this.lostFrames > 0 ? 0.55 : 0.35)
    if (lost) {
      this.lostFrames++
      // Hidden for a while: whatever the model learned just before (often the
      // person who walked in front) is suspect. Go back to how the player and
      // their surroundings looked when picked, so they can be found again.
      if (this.lostFrames === 4) {
        this.obj = [this.firstObj[0].slice(), this.firstObj[1].slice()]
        this.surround = this.firstSurround.slice()
        this.updateLikelihood()
      }
      const damp = this.lostFrames > 15 ? 0.85 : 0.97
      this.vx *= damp
      this.vy *= damp
      bx = Math.max(0, Math.min(W - 1, px))
      by = Math.max(0, Math.min(H - 1, py))
    } else {
      if (this.lostFrames > 0) {
        // Re-acquired: the coasting box wasn't where the player was, so the
        // jump back onto them says nothing about how fast they move.
        this.vx = 0
        this.vy = 0
      } else {
        // Unsure (someone overlapping, half hidden): lean on the motion model
        // like a Kalman filter would, and don't let the other person's motion
        // become ours.
        const gain = Math.min(1, Math.max(0.15, (confidence - 0.35) / 0.35))
        bx = px + (bx - px) * gain
        by = py + (by - py) * gain
        if (gain >= 1) {
          this.vx = 0.5 * this.vx + 0.5 * (bx - b.x)
          this.vy = 0.5 * this.vy + 0.5 * (by - b.y)
        }
      }
      this.lostFrames = 0
    }
    this.box = { x: bx, y: by, w: lost ? b.w : nw, h: lost ? b.h : nh }

    // Adapt slowly to lighting/pose when confident; stay anchored to the pick.
    if (!lost && confidence > 0.7) {
      for (const part of [0, 1] as const) {
        const cur = this.objectHist(frame, this.box, fg, part)
        const o = this.obj[part]
        const first = this.firstObj[part]
        for (let i = 0; i < NB; i++) o[i] = 0.97 * o[i] + 0.03 * (0.5 * cur[i] + 0.5 * first[i])
      }
      if (this.frames % 5 === 0) {
        const sur = this.surroundHist(frame, this.box)
        for (let i = 0; i < NB; i++) this.surround[i] = 0.8 * this.surround[i] + 0.2 * sur[i]
      }
      this.updateLikelihood()
    }
    return { ...this.box, confidence: lost ? Math.min(confidence, 0.3) : confidence, lost }
  }
}
