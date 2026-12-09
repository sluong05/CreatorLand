/**
 * Person-focused background removal for real footage (no green screen).
 *
 * MODNet is a portrait model: it works well when the person fills the frame
 * and badly when they are small in a wide shot. On Steven's tennis clips the
 * player is 10–30% of the frame height and a full-frame pass dropped the
 * player completely on ~13% of frames (back view, far side of the court,
 * motion blur), even on frames where the player is sharp.
 *
 * The same model run on a square crop around the person is reliable, so this
 * matter works the way a roto artist does:
 *
 *  1. DISCOVER: a full-frame pass (every frame) finds people as blobs of
 *     its matte.
 *  2. FOLLOW: every found person becomes a track. Each frame the model runs on
 *     a padded square crop around the track's last box, and the new box is
 *     taken from that crop's matte. A frame where the crop finds nobody keeps
 *     the box for up to `keepFrames` frames (a blurry swing, a missed frame),
 *     so the person is found again on the next frame instead of being lost.
 *     A cut to another shot drops all tracks.
 *  3. COMPOSE: the full-frame matte combined (max) with each crop's matte,
 *     feathered at the crop border, so nothing the plain full-frame cutout
 *     found is ever lost. People big in the
 *     frame (where the full-frame pass is already good and a crop would be
 *     clipped) keep the full-frame matte.
 *
 * Pure and engine-agnostic (no Node or Electron imports), so unit tests run it
 * against a fake engine.
 */
import type { MattingEngine } from './engine'

export interface MatteBox {
  x0: number
  y0: number
  /** Exclusive. */
  x1: number
  y1: number
  /** Matte pixels inside (at full resolution). */
  area: number
}

export interface PersonMatterOptions {
  /** Most people followed at once (each costs one model run per frame). */
  maxTracks?: number
  /** Frames a track survives without the person being found in its crop. */
  keepFrames?: number
  /** Crop padding around the person's box, as a fraction of the box's longer side on each side. */
  pad?: number
  /** Ignore blobs smaller than this fraction of the frame (noise, a ball, a far-off spectator's hand). */
  minAreaFrac?: number
  /**
   * A box whose longer side exceeds this fraction of the frame's shorter side is big enough for the
   * full-frame pass (which then runs every frame); only smaller people get crops. Measured on real
   * clips: crops help a person 10–30% of the frame tall, and hurt when the crop would be clipped.
   */
  closeUpFrac?: number
}

interface Track {
  box: MatteBox
  miss: number
  /** Recent largest matte area, decaying by half over `keepFrames`: a much smaller find is only part of the person. */
  ref: number
}

const ON = 128

/** Connected blobs of matte >= 128, measured on a grid of `step` pixels (8-connected). */
export function matteBlobs(alpha: Uint8Array, width: number, height: number, minArea: number, step = Math.max(1, Math.ceil(Math.max(width, height) / 640))): MatteBox[] {
  const gw = Math.ceil(width / step)
  const gh = Math.ceil(height / step)
  const label = new Int32Array(gw * gh).fill(-1)
  const out: MatteBox[] = []
  const stack: number[] = []
  const cell = step * step
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const g = gy * gw + gx
      if (label[g] !== -1) continue
      if (alpha[gy * step * width + gx * step] < ON) {
        label[g] = -2
        continue
      }
      const id = out.length
      const box: MatteBox = { x0: width, y0: height, x1: 0, y1: 0, area: 0 }
      label[g] = id
      stack.push(g)
      while (stack.length) {
        const c = stack.pop() as number
        const cx = c % gw
        const cy = (c - cx) / gw
        box.area += cell
        if (cx * step < box.x0) box.x0 = cx * step
        if (cy * step < box.y0) box.y0 = cy * step
        if (Math.min(width, (cx + 1) * step) > box.x1) box.x1 = Math.min(width, (cx + 1) * step)
        if (Math.min(height, (cy + 1) * step) > box.y1) box.y1 = Math.min(height, (cy + 1) * step)
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy
          if (ny < 0 || ny >= gh) continue
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx
            if (nx < 0 || nx >= gw) continue
            const n = ny * gw + nx
            if (label[n] !== -1) continue
            if (alpha[ny * step * width + nx * step] < ON) {
              label[n] = -2
              continue
            }
            label[n] = id
            stack.push(n)
          }
        }
      }
      out.push(box)
    }
  }
  return out.filter((b) => b.area >= minArea).sort((a, b) => b.area - a.area)
}

export function boxesTouch(a: MatteBox, b: MatteBox, margin = 0): boolean {
  return a.x0 - margin < b.x1 && b.x0 - margin < a.x1 && a.y0 - margin < b.y1 && b.y0 - margin < a.y1
}

function unionBox(a: MatteBox, b: MatteBox): MatteBox {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), area: a.area + b.area }
}

/** Square crop around a box: padded, at least `minSide`, inside the frame (so at most the frame's shorter side). */
export function squareAround(box: MatteBox, width: number, height: number, pad: number, minSide = 96): { x: number; y: number; side: number } {
  const longest = Math.max(box.x1 - box.x0, box.y1 - box.y0)
  let side = Math.round(Math.max(minSide, longest * (1 + 2 * pad)))
  side = Math.max(2, Math.min(side, width, height))
  const cx = (box.x0 + box.x1) / 2
  const cy = (box.y0 + box.y1) / 2
  const x = Math.round(Math.min(Math.max(0, cx - side / 2), width - side))
  const y = Math.round(Math.min(Math.max(0, cy - side / 2), height - side))
  return { x, y, side }
}

export function cropRgba(rgba: Uint8Array, width: number, x: number, y: number, side: number): Uint8Array {
  const out = new Uint8Array(side * side * 4)
  for (let r = 0; r < side; r++) {
    const from = ((y + r) * width + x) * 4
    out.set(rgba.subarray(from, from + side * 4), r * side * 4)
  }
  return out
}

/**
 * Lays a crop's matte into the frame matte: full weight inside, fading to the
 * existing value over the outer `feather` pixels so crop borders never show.
 * Takes the max, so it never lowers the frame matte.
 */
export function pasteMatte(dst: Uint8Array, width: number, src: Uint8Array, x: number, y: number, side: number, feather: number): void {
  const f = Math.max(1, feather)
  for (let r = 0; r < side; r++) {
    const er = Math.min(r, side - 1 - r)
    for (let c = 0; c < side; c++) {
      const e = Math.min(er, c, side - 1 - c)
      const s = src[r * side + c]
      const i = (y + r) * width + x + c
      const d = dst[i]
      const v = e >= f ? s : Math.round(d + ((s - d) * e) / f)
      if (v > d) dst[i] = v
    }
  }
}

export class PersonMatter {
  private tracks: Track[] = []
  private thumb: Float32Array | null = null
  private readonly o: Required<PersonMatterOptions>
  /** Model runs so far (for tests and progress). */
  runs = 0

  private readonly engine: MattingEngine

  constructor(engine: MattingEngine, opts: PersonMatterOptions = {}) {
    this.engine = engine
    this.o = {
      maxTracks: opts.maxTracks ?? 3,
      keepFrames: opts.keepFrames ?? 30,
      pad: opts.pad ?? 0.35,
      minAreaFrac: opts.minAreaFrac ?? 0.0004,
      closeUpFrac: opts.closeUpFrac ?? 0.45
    }
  }

  /** Boxes of the people being followed (after the last frame). */
  get people(): MatteBox[] {
    return this.tracks.map((t) => ({ ...t.box }))
  }

  private async run(rgba: Uint8Array, w: number, h: number): Promise<Uint8Array> {
    this.runs++
    return this.engine.matte(rgba, w, h)
  }

  /** RGBA frame in, one alpha byte per pixel out. Call once per frame, in order. */
  async matte(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array> {
    const o = this.o
    const minArea = Math.max(4, o.minAreaFrac * width * height)
    const closeUp = o.closeUpFrac * Math.min(width, height)
    const isClose = (b: MatteBox) => Math.max(b.x1 - b.x0, b.y1 - b.y0) >= closeUp
    const decay = Math.pow(0.5, 1 / Math.max(1, o.keepFrames))
    // A cut to another shot: forget where people were.
    const thumb = thumbnail(rgba, width, height)
    const cut = this.thumb !== null && thumbDiff(thumb, this.thumb) > 40
    this.thumb = thumb
    if (cut) this.tracks = []

    // The full-frame pass runs every frame: it finds new people, and wherever a crop does worse
    // than it (it happens: a dark kit on a dark curtain), its matte is kept, so a cutout is never
    // missing anything the plain full-frame cutout had.
    const full = await this.run(rgba, width, height)
    const cands: Track[] = this.tracks.map((t) => ({ ...t }))
    for (const b of matteBlobs(full, width, height, minArea)) {
      const hit = cands.find((c) => boxesTouch(c.box, b))
      if (hit) {
        if (isClose(b)) {
          hit.box = b
          hit.miss = 0
        } else if (b.area > hit.box.area) {
          // The full frame shows more of the person than the crop did last frame: widen the crop.
          hit.box = { ...unionBox(hit.box, b), area: b.area }
          hit.ref = Math.max(hit.ref, b.area)
        }
      } else if (cands.length < o.maxTracks || isClose(b)) cands.push({ box: b, miss: 0, ref: b.area })
    }

    const out = full.slice()
    const next: Track[] = []
    for (const c of cands) {
      if (isClose(c.box)) {
        // Big in the frame: the full-frame pass is the good one (a crop would cut the person off).
        const blobs = matteBlobs(full, width, height, minArea).filter((b) => boxesTouch(b, c.box, 0.1 * Math.min(width, height)))
        if (blobs.length) {
          const box = blobs.reduce(unionBox)
          next.push({ box, miss: 0, ref: box.area })
        } else if (c.miss < o.keepFrames) next.push({ ...c, miss: c.miss + 1 })
        continue
      }
      const { x, y, side } = squareAround(c.box, width, height, o.pad)
      const m = await this.run(cropRgba(rgba, width, x, y, side), side, side)
      // Combined with the full-frame matte (max): on real clips each pass finds body parts the other
      // misses (a torso against the net, legs in a blurred step), and letting the crop replace the
      // full-frame matte lost a torso now and then.
      pasteMatte(out, width, m, x, y, side, Math.max(2, Math.round(side * 0.06)))
      // The person = blobs in the crop that touch the previous box (a racket arm can be its own blob), else the biggest.
      const local = matteBlobs(m, side, side, minArea).map((b) => ({ x0: b.x0 + x, y0: b.y0 + y, x1: b.x1 + x, y1: b.y1 + y, area: b.area }))
      const mine = local.filter((b) => boxesTouch(b, c.box, 0.15 * Math.max(c.box.x1 - c.box.x0, c.box.y1 - c.box.y0)))
      const found = mine.length ? mine : local.slice(0, 1)
      const ref = c.ref * decay
      if (found.length) {
        const box = found.reduce(unionBox)
        // Only part of the person was found (legs under a blurred swing, a back view the model half-misses):
        // re-centring on that part would cut the rest off next frame and the box would shrink away.
        // Keep the old box, stretched to follow the part that was found.
        if (box.area < 0.5 * ref && c.miss < o.keepFrames) next.push({ box: { ...unionBox(c.box, box), area: c.box.area }, miss: c.miss + 1, ref })
        else next.push({ box: { ...limitShrink(c.box, box, 0.3 / Math.max(1, o.keepFrames)), area: box.area }, miss: 0, ref: Math.max(ref, box.area) })
      } else if (c.miss < o.keepFrames) next.push({ ...c, miss: c.miss + 1, ref })
    }

    // Two tracks that end up on the same person merge.
    const merged: Track[] = []
    for (const t of next) {
      const same = merged.find((m) => overlapFrac(m.box, t.box) > 0.5)
      if (same) {
        if (t.miss < same.miss || (t.miss === same.miss && t.box.area > same.box.area)) Object.assign(same, t)
      } else merged.push(t)
    }
    // Over the limit (a close-up walked in): keep the people seen most recently, biggest first.
    this.tracks = merged.sort((p, q) => p.miss - q.miss || q.box.area - p.box.area).slice(0, o.maxTracks)
    return out
  }
}

/**
 * The new box, but no edge moves inwards by more than `frac` of the old box's
 * size per frame. Growing is free. A person never shrinks fast, while a matte
 * that briefly loses the head or the legs does, and a crop re-centred on the
 * remaining part would cut the rest off for good.
 */
export function limitShrink(prev: MatteBox, next: MatteBox, frac: number): MatteBox {
  const dx = frac * (prev.x1 - prev.x0)
  const dy = frac * (prev.y1 - prev.y0)
  // Moving: shift the old box along before limiting, so a running player isn't held back. The shift is
  // the smaller move of the two edges (zero if they move apart or together), so losing the head moves nothing.
  const mx = commonMove(next.x0 - prev.x0, next.x1 - prev.x1)
  const my = commonMove(next.y0 - prev.y0, next.y1 - prev.y1)
  return {
    x0: Math.min(next.x0, prev.x0 + mx + dx),
    y0: Math.min(next.y0, prev.y0 + my + dy),
    x1: Math.max(next.x1, prev.x1 + mx - dx),
    y1: Math.max(next.y1, prev.y1 + my - dy),
    area: next.area
  }
}

const TW = 32
const TH = 32

/** Mean colour of a 32x32 grid of cells (for spotting cuts). */
function thumbnail(rgba: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(TW * TH * 3)
  const cnt = new Float32Array(TW * TH)
  const step = Math.max(1, Math.floor(Math.min(width, height) / 128))
  for (let y = 0; y < height; y += step) {
    const ty = Math.min(TH - 1, Math.floor((y * TH) / height))
    for (let x = 0; x < width; x += step) {
      const t = ty * TW + Math.min(TW - 1, Math.floor((x * TW) / width))
      const i = (y * width + x) * 4
      out[t * 3] += rgba[i]
      out[t * 3 + 1] += rgba[i + 1]
      out[t * 3 + 2] += rgba[i + 2]
      cnt[t]++
    }
  }
  for (let t = 0; t < TW * TH; t++) for (let c = 0; c < 3; c++) out[t * 3 + c] /= Math.max(1, cnt[t])
  return out
}

/** Mean absolute colour difference (0..255) between two thumbnails. */
function thumbDiff(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
  return s / a.length
}

function commonMove(a: number, b: number): number {
  if (a > 0 && b > 0) return Math.min(a, b)
  if (a < 0 && b < 0) return Math.max(a, b)
  return 0
}

function overlapFrac(a: MatteBox, b: MatteBox): number {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
  const small = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0))
  return small > 0 ? (ix * iy) / small : 0
}
