/**
 * Signed distance field + coverage for rasterized masks (star, polygon, heart,
 * text, pen). Pure TypeScript and deterministic, shared by the GPU and CPU
 * pixel paths: both upload / read the SAME coverage bytes, so preview, GPU
 * export and the CPU fallback match exactly.
 *
 * Pipeline: the renderer fills the shape into an anti-aliased alpha grid at a
 * bounded resolution (≤ ~0.5 MP, padded so shapes reaching past the layer edge
 * still shrink correctly), `signedDistance` turns it into distances (exact
 * Euclidean distance transform, Felzenszwalb & Huttenlocher), and `coverage`
 * samples that bilinearly at the layer's output size applying the very same
 * expansion + feather ramp the shaders use for rectangle / ellipse masks.
 */

const INF = 1e20

/** Exact 1D squared distance transform of f (length n) into d (scratch v, z). */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0
  v[0] = 0
  z[0] = -INF
  z[1] = INF
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    while (s <= z[k]) {
      k--
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = INF
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const dq = q - v[k]
    d[q] = dq * dq + f[v[k]]
  }
}

/** In-place 2D squared distance transform of `grid` (initial values = squared seed offsets, INF elsewhere). */
function edt2d(grid: Float64Array, w: number, h: number): void {
  const n = Math.max(w, h)
  const f = new Float64Array(n)
  const d = new Float64Array(n)
  const v = new Int32Array(n)
  const z = new Float64Array(n + 1)
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x]
    edt1d(f, h, d, v, z)
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y]
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x]
    edt1d(f, w, d, v, z)
    for (let x = 0; x < w; x++) grid[y * w + x] = d[x]
  }
}

/**
 * Signed distance (grid px, negative inside) from an anti-aliased alpha grid
 * (0..255, one byte per cell). Edge cells seed the transform with their
 * sub-pixel offset (alpha 0.5 = edge through the cell centre), as in TinySDF.
 */
export function signedDistance(alpha: ArrayLike<number>, w: number, h: number): Float32Array {
  const toIn = new Float64Array(w * h)
  const toOut = new Float64Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i] / 255
    if (a >= 1) {
      toIn[i] = 0
      toOut[i] = INF
    } else if (a <= 0) {
      toIn[i] = INF
      toOut[i] = 0
    } else {
      const d = 0.5 - a
      toIn[i] = d > 0 ? d * d : 0
      toOut[i] = d < 0 ? d * d : 0
    }
  }
  edt2d(toIn, w, h)
  edt2d(toOut, w, h)
  const out = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const a = toIn[i] >= INF ? 1e6 : Math.sqrt(toIn[i])
    const b = toOut[i] >= INF ? 1e6 : Math.sqrt(toOut[i])
    out[i] = a - b
  }
  return out
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Same ramp as `coverage()` in layerProcessor.ts / cpuProcessor.ts. */
export function featherCoverage(sd: number, featherPx: number): number {
  const f = Math.max(featherPx, 1)
  return 1 - smoothstep(-f * 0.5, f * 0.5, sd)
}

/** Raster plan for a mask of output size outW×outH: grid scale and padding. */
export interface MaskGrid {
  /** Grid cells per output px. */
  scale: number
  /** Inner grid size (covers the layer) and padding cells on every side. */
  innerW: number
  innerH: number
  pad: number
  /** Full grid size = inner + 2·pad. */
  gridW: number
  gridH: number
}

export const MAX_MASK_GRID_PIXELS = 520_000

export function planMaskGrid(outW: number, outH: number, featherPx: number, expansionPx: number): MaskGrid {
  const scale = Math.min(1, Math.sqrt(MAX_MASK_GRID_PIXELS / Math.max(1, outW * outH)))
  const innerW = Math.max(1, Math.round(outW * scale))
  const innerH = Math.max(1, Math.round(outH * scale))
  const pad = Math.min(512, Math.ceil((Math.abs(expansionPx) + featherPx) * scale) + 2)
  return { scale, innerW, innerH, pad, gridW: innerW + 2 * pad, gridH: innerH + 2 * pad }
}

/**
 * Coverage bytes (outW×outH, row 0 = top) from a signed distance grid laid out
 * by `planMaskGrid`. Invert is NOT applied (the shaders do it).
 */
export function coverageFromDistance(sd: Float32Array, g: MaskGrid, outW: number, outH: number, featherPx: number, expansionPx: number): Uint8Array {
  const out = new Uint8Array(outW * outH)
  const sx = g.innerW / outW
  const sy = g.innerH / outH
  const toPx = 1 / g.scale
  const f = Math.max(featherPx, 1)
  const lo = -f * 0.5
  const span = f
  const xs0 = new Int32Array(outW)
  const xs1 = new Int32Array(outW)
  const xt = new Float32Array(outW)
  for (let x = 0; x < outW; x++) {
    let gx = (x + 0.5) * sx - 0.5 + g.pad
    gx = Math.min(g.gridW - 1, Math.max(0, gx))
    const x0 = Math.floor(gx)
    xs0[x] = x0
    xs1[x] = Math.min(g.gridW - 1, x0 + 1)
    xt[x] = gx - x0
  }
  for (let y = 0; y < outH; y++) {
    let gy = (y + 0.5) * sy - 0.5 + g.pad
    gy = Math.min(g.gridH - 1, Math.max(0, gy))
    const y0 = Math.floor(gy)
    const y1 = Math.min(g.gridH - 1, y0 + 1)
    const ty = gy - y0
    const r0 = y0 * g.gridW
    const r1 = y1 * g.gridW
    for (let x = 0; x < outW; x++) {
      const tx = xt[x]
      const a = sd[r0 + xs0[x]] + (sd[r0 + xs1[x]] - sd[r0 + xs0[x]]) * tx
      const b = sd[r1 + xs0[x]] + (sd[r1 + xs1[x]] - sd[r1 + xs0[x]]) * tx
      const d = (a + (b - a) * ty) * toPx - expansionPx
      let t = (d - lo) / span
      t = t < 0 ? 0 : t > 1 ? 1 : t
      out[y * outW + x] = Math.round((1 - t * t * (3 - 2 * t)) * 255)
    }
  }
  return out
}
