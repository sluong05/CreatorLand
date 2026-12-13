/**
 * Tennis ball detection and tracking for the "Follow ball" camera (no DOM,
 * no Node, no model download).
 *
 * A tennis ball in courtside footage is a few pixels wide, often a blurred
 * streak, and looks like a lot of other things (line ends, shoe soles, balls
 * on the next court). A single frame can't say which speck is the ball, but
 * its MOTION can: the ball is the small thing that is somewhere new in every
 * frame and moves along a smooth arc between hits and bounces. So:
 *
 *  1. Detect (per frame): pixels that differ from BOTH the previous and the
 *     next frame in the same direction (three-frame differencing: the ball's
 *     position in this frame only, not where it was or will be), weighted up
 *     for yellow. Small connected blobs are candidates; blobs inside a large
 *     moving region (a running player's limbs, racket) are dropped.
 *  2. Link: seed short tracks from candidate triplets that move at a steady
 *     velocity, then grow each seed forward and backward with a
 *     constant-velocity prediction, bridging a few missed frames.
 *  3. Select: pick the set of non-overlapping tracks that explains the
 *     clip best (dynamic programming over time). A jump between consecutive
 *     tracks costs more the further the ball would have had to fly in the
 *     gap, so a ball on another court can't steal the camera for long.
 *  4. Fill: short gaps between chosen tracks are interpolated; longer ones are
 *     reported as "ball not visible" (confidence 0) so the camera can fall
 *     back to the player.
 *
 * Frames are packed RGB (3 bytes per pixel).
 */

export interface BallFrame {
  width: number
  height: number
  /** Packed RGB, row-major, 3 bytes per pixel. */
  data: Uint8Array
}

export interface BallCandidate {
  /** Centre in pixels. */
  x: number
  y: number
  /** Blob size in pixels. */
  area: number
  /** Detection strength (higher = more ball-like). */
  score: number
}

export interface BallPoint {
  /** Frame index. */
  i: number
  /** Centre in pixels (frame space). */
  x: number
  y: number
  /** 0 = not visible (filled/held), else detection confidence 0..1. */
  confidence: number
  /** True when this point was interpolated between detections. */
  filled?: boolean
}

export interface BallDetectOptions {
  /** Minimum combined pixel response (0..255). Default 18. */
  threshold?: number
  /** Most candidates kept per frame. Default 24. */
  maxCandidates?: number
  /**
   * Regions to ignore (pixels): e.g. a burned-in scoreboard. Candidates whose
   * centre falls inside are dropped.
   */
  ignore?: readonly { x0: number; y0: number; x1: number; y1: number }[]
}

const luma = (d: Uint8Array, p: number) => (77 * d[p] + 150 * d[p + 1] + 29 * d[p + 2]) >> 8
/** "Yellowness": high for a tennis ball (R and G high, B low). */
const yel = (d: Uint8Array, p: number) => Math.min(d[p], d[p + 1]) - d[p + 2]

/** Block size (pixels) of the big-mover map. */
const BLOCK = 8

/**
 * Blocks covered by something much bigger than a ball that moves (players,
 * rackets, a ball kid): blocks where many pixels changed between frames,
 * grouped; groups of several blocks are big movers, grown by one block.
 * Indexed by block row * blocksPerRow + block column.
 */
export function bigMovers(prev: BallFrame, cur: BallFrame, next: BallFrame): Uint8Array {
  const W = cur.width
  const H = cur.height
  const B = BLOCK
  const BW = Math.ceil(W / B)
  const BH = Math.ceil(H / B)
  const cnt = new Uint16Array(BW * BH)
  const a = prev.data
  const b = cur.data
  const c = next.data
  for (let j = 0; j < H; j++) {
    const row = ((j / B) | 0) * BW
    for (let i = 0, p = j * W * 3; i < W; i++, p += 3) {
      const l = luma(b, p)
      if (Math.abs(l - luma(a, p)) > 14 || Math.abs(l - luma(c, p)) > 14) cnt[row + ((i / B) | 0)]++
    }
  }
  const on = new Uint8Array(BW * BH)
  for (let k = 0; k < on.length; k++) if (cnt[k] >= 6) on[k] = 1
  const out = new Uint8Array(BW * BH)
  const seen = new Uint8Array(BW * BH)
  const comp: number[] = []
  for (let k0 = 0; k0 < on.length; k0++) {
    if (!on[k0] || seen[k0]) continue
    comp.length = 0
    const stack = [k0]
    seen[k0] = 1
    let x0 = BW
    let x1 = 0
    let y0 = BH
    let y1 = 0
    while (stack.length) {
      const k = stack.pop()!
      comp.push(k)
      const i = k % BW
      const j = (k - i) / BW
      if (i < x0) x0 = i
      if (i > x1) x1 = i
      if (j < y0) y0 = j
      if (j > y1) y1 = j
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di
          const jj = j + dj
          if (ii < 0 || jj < 0 || ii >= BW || jj >= BH) continue
          const nk = jj * BW + ii
          if (!on[nk] || seen[nk]) continue
          seen[nk] = 1
          stack.push(nk)
        }
    }
    // A ball (even blurred, seen at three places) covers a thin line of blocks.
    const span = Math.max(x1 - x0, y1 - y0) + 1
    if (comp.length <= 4 || (span <= 8 && comp.length <= 1.7 * span + 1)) continue
    for (const k of comp) {
      const i = k % BW
      const j = (k - i) / BW
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di
          const jj = j + dj
          if (ii >= 0 && jj >= 0 && ii < BW && jj < BH) out[jj * BW + ii] = 1
        }
    }
  }
  return out
}

/**
 * Ball candidates in `cur` given its neighbours. Response per pixel is the
 * smaller of the two changes (to prev and to next) when both have the same
 * sign, in brightness or in yellowness.
 */
export function detectBallCandidates(prev: BallFrame, cur: BallFrame, next: BallFrame, opts: BallDetectOptions = {}): BallCandidate[] {
  const W = cur.width
  const H = cur.height
  const n = W * H
  const a = prev.data
  const b = cur.data
  const c = next.data
  const resp = new Uint8Array(n)
  const hist = new Uint32Array(256)
  for (let k = 0, p = 0; k < n; k++, p += 3) {
    const lb = luma(b, p)
    const l1 = lb - luma(a, p)
    const l2 = lb - luma(c, p)
    let r = 0
    if (l1 > 0 && l2 > 0) r = Math.min(l1, l2)
    else if (l1 < 0 && l2 < 0) r = Math.min(-l1, -l2) * 0.7
    const yb = yel(b, p)
    const y1 = yb - yel(a, p)
    const y2 = yb - yel(c, p)
    if (y1 > 0 && y2 > 0) r = Math.max(r, Math.min(y1, y2) * 1.6)
    // A ball is yellow-ish even when blurred: small bonus for absolute yellowness.
    if (r > 0 && yb > 25) r *= 1.25
    const v = r > 255 ? 255 : r | 0
    resp[k] = v
    hist[v]++
  }
  // Noise floor: 99.5th percentile of the response (most of the frame is static).
  let acc = 0
  let p99 = 0
  for (; p99 < 256; p99++) {
    acc += hist[p99]
    if (acc >= n * 0.995) break
  }
  const thr = Math.max(opts.threshold ?? 18, p99 + 4)
  const busy = bigMovers(prev, cur, next)
  const B = BLOCK
  const BW = Math.ceil(W / B)
  // Moving-pixel mask at a lower threshold, for the "is this part of a big mover" test.
  const low = Math.max(10, thr * 0.5)
  const mask = new Uint8Array(n)
  for (let k = 0; k < n; k++) if (resp[k] >= low) mask[k] = 1
  // Integral image of the low mask.
  const S = new Uint32Array((W + 1) * (H + 1))
  for (let j = 0; j < H; j++) {
    let row = 0
    for (let i = 0; i < W; i++) {
      row += mask[j * W + i]
      S[(j + 1) * (W + 1) + i + 1] = S[j * (W + 1) + i + 1] + row
    }
  }
  const boxCount = (x0: number, y0: number, x1: number, y1: number) => {
    x0 = Math.max(0, Math.min(W, x0))
    x1 = Math.max(0, Math.min(W, x1))
    y0 = Math.max(0, Math.min(H, y0))
    y1 = Math.max(0, Math.min(H, y1))
    if (x1 <= x0 || y1 <= y0) return 0
    const w = W + 1
    return S[y1 * w + x1] - S[y0 * w + x1] - S[y1 * w + x0] + S[y0 * w + x0]
  }

  // Blobs over the high threshold (8-connected).
  const maxSide = Math.max(6, Math.round(W * 0.035))
  const maxArea = Math.max(12, Math.round((W * 0.012) ** 2 * 3))
  const seen = new Uint8Array(n)
  const out: BallCandidate[] = []
  const stack: number[] = []
  for (let k0 = 0; k0 < n; k0++) {
    if (seen[k0] || resp[k0] < thr) continue
    stack.length = 0
    stack.push(k0)
    seen[k0] = 1
    let area = 0
    let sw = 0
    let sx = 0
    let sy = 0
    let x0 = W
    let y0 = H
    let x1 = 0
    let y1 = 0
    let peak = 0
    while (stack.length) {
      const k = stack.pop()!
      const i = k % W
      const j = (k - i) / W
      const w = resp[k]
      area++
      sw += w
      sx += w * i
      sy += w * j
      if (w > peak) peak = w
      if (i < x0) x0 = i
      if (i > x1) x1 = i
      if (j < y0) y0 = j
      if (j > y1) y1 = j
      if (area > maxArea * 4) continue
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          const ii = i + di
          const jj = j + dj
          if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue
          const nk = jj * W + ii
          if (seen[nk] || resp[nk] < thr) continue
          seen[nk] = 1
          stack.push(nk)
        }
    }
    const bw = x1 - x0 + 1
    const bh = y1 - y0 + 1
    if (area > maxArea || bw > maxSide || bh > maxSide) continue
    const cx = sx / sw
    const cy = sy / sw
    if (opts.ignore?.some((r) => cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1)) continue
    // Inside a person-sized moving region (a running player's limbs, racket, shirt)?
    if (busy[((Math.round(cy) / B) | 0) * BW + ((Math.round(cx) / B) | 0)]) continue
    // Part of a big mover? Count moving pixels in a ring around the blob.
    const pad = Math.max(4, Math.round(Math.max(bw, bh) * 1.5))
    const ringAll = boxCount(x0 - pad, y0 - pad, x1 + 1 + pad, y1 + 1 + pad)
    const inner = boxCount(x0 - 1, y0 - 1, x1 + 2, y1 + 2)
    const ringArea = (bw + 2 * pad) * (bh + 2 * pad) - (bw + 2) * (bh + 2)
    const ringFrac = ringArea > 0 ? (ringAll - inner) / ringArea : 0
    if (ringFrac > 0.12) continue
    // Yellowness at the centre pixel helps break ties with specks.
    const ci = Math.round(cx)
    const cj = Math.round(cy)
    const yc = yel(b, (cj * W + ci) * 3)
    const isolation = 1 - Math.min(1, ringFrac / 0.12)
    const score = (peak / 64) * Math.min(1, Math.sqrt(area) / 2) * (0.5 + 0.5 * isolation) * (yc > 20 ? 1.4 : 1)
    out.push({ x: cx, y: cy, area, score })
  }
  out.sort((p, q) => q.score - p.score)
  return out.slice(0, opts.maxCandidates ?? 24)
}

// ---------------------------------------------------------------------------
// Linking
// ---------------------------------------------------------------------------

export interface BallTrackOptions {
  /** Analysis frame rate. */
  fps: number
  /** Frame width in pixels (sets speed limits). */
  width: number
  height: number
  /** Longest run of missed frames bridged inside one track (seconds). Default 0.1. */
  maxMissSec?: number
  /** Longest gap between chosen tracks that is interpolated (seconds). Default 0.35. */
  maxFillSec?: number
}

interface Tracklet {
  /** Frame index → point. */
  pts: { i: number; x: number; y: number; score: number }[]
  score: number
}

/** Fastest plausible ball motion, pixels per frame (a serve crosses the frame in ~0.5 s). */
function maxStep(o: BallTrackOptions): number {
  return (o.width * 2.2) / o.fps
}

function grow(cands: readonly BallCandidate[][], seed: Tracklet['pts'], o: BallTrackOptions, dir: 1 | -1, used: Set<number>[]): Tracklet['pts'] {
  const pts = dir === 1 ? [...seed] : [...seed].reverse()
  const maxMiss = Math.max(1, Math.round((o.maxMissSec ?? 0.1) * o.fps))
  const vmax = maxStep(o)
  for (;;) {
    const last = pts[pts.length - 1]
    const prev = pts[pts.length - 2]
    const di = last.i - prev.i
    const vx = (last.x - prev.x) / di
    const vy = (last.y - prev.y) / di
    let got: { i: number; x: number; y: number; score: number; idx: number } | null = null
    for (let k = 1; k <= maxMiss + 1 && !got; k++) {
      const fi = last.i + dir * k
      if (fi < 0 || fi >= cands.length) break
      const px = last.x + vx * k * dir
      const py = last.y + vy * k * dir
      // Bounces and hits change direction: allow a generous but bounded error.
      const speed = Math.hypot(vx, vy)
      const tol = (3 + 0.35 * speed) * Math.sqrt(k) + (o.width * 0.004)
      let best = Infinity
      cands[fi].forEach((c, idx) => {
        if (used[fi].has(idx)) return
        const e = Math.hypot(c.x - px, c.y - py)
        if (e > tol) return
        if (Math.hypot(c.x - last.x, c.y - last.y) > vmax * k) return
        const cost = e / tol - 0.3 * Math.min(1, c.score)
        if (cost < best) {
          best = cost
          got = { i: fi, x: c.x, y: c.y, score: c.score, idx }
        }
      })
    }
    if (!got) break
    const g = got as { i: number; x: number; y: number; score: number; idx: number }
    used[g.i].add(g.idx)
    pts.push({ i: g.i, x: g.x, y: g.y, score: g.score })
  }
  return dir === 1 ? pts : pts.reverse()
}

/** Short, steady tracks through the candidates (each candidate used at most once). */
export function buildTracklets(cands: readonly BallCandidate[][], o: BallTrackOptions): Tracklet[] {
  const used = cands.map(() => new Set<number>())
  const vmax = maxStep(o)
  const minStep = Math.max(0.6, o.width * 0.0008)
  // Seeds: triplets in frames i-1, i, i+1 with near-constant velocity, strongest first.
  const seeds: { score: number; pts: Tracklet['pts']; idx: [number, number, number] }[] = []
  for (let i = 1; i + 1 < cands.length; i++) {
    for (let b = 0; b < cands[i].length; b++) {
      const B = cands[i][b]
      for (let a = 0; a < cands[i - 1].length; a++) {
        const A = cands[i - 1][a]
        const d1 = Math.hypot(B.x - A.x, B.y - A.y)
        if (d1 > vmax || d1 < minStep) continue
        for (let c = 0; c < cands[i + 1].length; c++) {
          const C = cands[i + 1][c]
          const d2 = Math.hypot(C.x - B.x, C.y - B.y)
          if (d2 > vmax || d2 < minStep) continue
          const acc = Math.hypot(C.x - 2 * B.x + A.x, C.y - 2 * B.y + A.y)
          if (acc > 2 + 0.25 * Math.max(d1, d2)) continue
          seeds.push({
            score: A.score + B.score + C.score - acc / (2 + 0.25 * Math.max(d1, d2)),
            pts: [
              { i: i - 1, x: A.x, y: A.y, score: A.score },
              { i, x: B.x, y: B.y, score: B.score },
              { i: i + 1, x: C.x, y: C.y, score: C.score }
            ],
            idx: [a, b, c]
          })
        }
      }
    }
  }
  seeds.sort((p, q) => q.score - p.score)
  const out: Tracklet[] = []
  for (const s of seeds) {
    const [a, b, c] = s.idx
    const i = s.pts[1].i
    if (used[i - 1].has(a) || used[i].has(b) || used[i + 1].has(c)) continue
    used[i - 1].add(a)
    used[i].add(b)
    used[i + 1].add(c)
    let pts = grow(cands, s.pts, o, 1, used)
    pts = grow(cands, pts, o, -1, used)
    // Three or four lucky specks in a row are common in noisy footage.
    if (pts.length < 5) continue
    // Static specks that flicker (lights, line ends) barely move overall.
    const span = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y)
    if (span < o.width * 0.01 * Math.min(4, pts.length / 3)) continue
    const score = pts.reduce((acc, p) => acc + 0.5 + Math.min(1.5, p.score), 0)
    out.push({ pts, score })
  }
  return out.sort((p, q) => p.pts[0].i - q.pts[0].i)
}

/**
 * Best chain of non-overlapping tracklets: each one's value is its score; the
 * link between two consecutive ones costs the jump the ball would have to
 * make over the gap (and a little for the gap itself).
 */
export function selectTracklets(tracks: readonly Tracklet[], o: BallTrackOptions): Tracklet[] {
  const n = tracks.length
  if (!n) return []
  const best = new Float64Array(n)
  const from = new Int32Array(n).fill(-1)
  /** Where tracklet k starts when it follows its chosen predecessor (index into its points). */
  const cut = new Int32Array(n)
  const vmax = maxStep(o)
  // Tracklets often overlap a little (one grew past a hit into noise); the
  // later one may then be cut to start after the earlier one ends.
  const maxOverlap = Math.round(0.3 * o.fps)
  const value = (T: Tracklet, from: number) => {
    let v = 0
    for (let q = from; q < T.pts.length; q++) v += 0.5 + Math.min(1.5, T.pts[q].score)
    return v
  }
  for (let k = 0; k < n; k++) {
    const T = tracks[k]
    best[k] = T.score
    for (let j = 0; j < k; j++) {
      const P = tracks[j]
      const e = P.pts[P.pts.length - 1]
      let c = 0
      while (c < T.pts.length && T.pts[c].i <= e.i) c++
      if (T.pts.length - c < 3 || T.pts[c].i - T.pts[0].i > maxOverlap) continue
      const s = T.pts[c]
      const gap = Math.max(1, s.i - e.i)
      const dist = Math.hypot(s.x - e.x, s.y - e.y)
      // The ball can't be in two far-apart places in quick succession.
      if (dist > vmax * gap * 1.2 + o.width * 0.02) continue
      // A jump of 5% of the frame costs ~1 point, and far jumps (a ball on
      // another court) cost much more than near ones.
      const jump = (dist / (o.width * 0.05)) ** 1.5
      const cost = jump * (gap < 4 ? 0.5 : 1) + (gap / o.fps) * 2
      const v = best[j] + (c ? value(T, c) : T.score) - cost
      if (v > best[k]) {
        best[k] = v
        from[k] = j
        cut[k] = c
      }
    }
  }
  let k = 0
  for (let i = 1; i < n; i++) if (best[i] > best[k]) k = i
  const chain: Tracklet[] = []
  for (; k >= 0; k = from[k]) {
    const T = tracks[k]
    const c = from[k] >= 0 ? cut[k] : 0
    chain.push(c ? { pts: T.pts.slice(c), score: value(T, c) } : T)
  }
  return chain.reverse()
}

/**
 * Ball position for every frame 0..frames-1: detections where the chosen
 * tracks saw it, interpolated across short gaps, confidence 0 elsewhere
 * (position held from the nearest sighting).
 */
export function ballPath(chain: readonly Tracklet[], frames: number, o: BallTrackOptions): BallPoint[] {
  const out: BallPoint[] = Array.from({ length: frames }, (_, i) => ({ i, x: NaN, y: NaN, confidence: 0 }))
  for (const t of chain)
    for (const p of t.pts) {
      if (p.i < 0 || p.i >= frames) continue
      const cur = out[p.i]
      const conf = Math.min(1, 0.45 + 0.35 * Math.min(1.5, p.score))
      if (!Number.isNaN(cur.x) && cur.confidence >= conf) continue
      out[p.i] = { i: p.i, x: p.x, y: p.y, confidence: conf }
    }
  const maxFill = Math.max(1, Math.round((o.maxFillSec ?? 0.35) * o.fps))
  let last = -1
  for (let i = 0; i < frames; i++) {
    if (Number.isNaN(out[i].x)) continue
    if (last >= 0 && i - last > 1 && i - last <= maxFill + 1) {
      const A = out[last]
      const B = out[i]
      for (let k = last + 1; k < i; k++) {
        const f = (k - last) / (i - last)
        out[k] = { i: k, x: A.x + (B.x - A.x) * f, y: A.y + (B.y - A.y) * f, confidence: Math.min(A.confidence, B.confidence) * 0.8, filled: true }
      }
    }
    last = i
  }
  // Hold through the rest (confidence stays 0).
  const firstSeen = out.findIndex((p) => !Number.isNaN(p.x))
  if (firstSeen < 0) return out.map((p) => ({ ...p, x: o.width / 2, y: o.height / 2 }))
  let hold = out[firstSeen]
  for (let i = 0; i < frames; i++) {
    if (!Number.isNaN(out[i].x)) hold = out[i]
    else out[i] = { i, x: hold.x, y: hold.y, confidence: 0 }
  }
  return out
}

/** The whole pipeline over per-frame candidates. */
export function trackBall(cands: readonly BallCandidate[][], o: BallTrackOptions): BallPoint[] {
  const tracks = buildTracklets(cands, o)
  const chain = selectTracklets(tracks, o)
  return ballPath(chain, cands.length, o)
}

/**
 * Streaming detector: feed frames in order, get each frame's candidates one
 * frame later (it needs the next frame). Call `flush()` at the end for the
 * last frame.
 */
export class BallDetector {
  private a: BallFrame | null = null
  private b: BallFrame | null = null
  readonly candidates: BallCandidate[][] = []

  private readonly opts: BallDetectOptions

  constructor(opts: BallDetectOptions = {}) {
    this.opts = opts
  }

  push(f: BallFrame): void {
    if (this.a && this.b) this.candidates.push(detectBallCandidates(this.a, this.b, f, this.opts))
    else if (this.b) this.candidates.push([]) // first frame: no previous frame
    this.a = this.b
    this.b = f
  }

  flush(): BallCandidate[][] {
    if (this.b) this.candidates.push([])
    this.a = this.b = null
    return this.candidates
  }
}
