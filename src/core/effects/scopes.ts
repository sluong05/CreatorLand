/**
 * Video scopes (CO-014): histogram, luma waveform, RGB parade and
 * vectorscope computed from a (downscaled) RGBA frame. Pure; the Player's
 * scopes panel feeds it the preview canvas at ~10 Hz and draws the counts.
 *
 * Conventions:
 *  - Luma and chroma use BT.709 (the editor's working space):
 *    Y = 0.2126 R + 0.7152 G + 0.0722 B, Cb = (B − Y) / 1.8556,
 *    Cr = (R − Y) / 1.5748, both in -0.5..0.5.
 *  - Waveform / parade bins: column x of the frame (scaled to `cols`) ×
 *    256 levels, level 255 = full scale.
 *  - Vectorscope: VS×VS bins, centre = neutral, Cb to the right, Cr up,
 *    ±0.5 at the edges.
 */
export const VS = 128

export interface Scopes {
  w: number
  h: number
  /** 256 bins each: R, G, B, luma. */
  histogram: [Uint32Array, Uint32Array, Uint32Array, Uint32Array]
  /** Columns of the waveform / parade. */
  cols: number
  /** cols × 256 (index = level × cols + col), luma. */
  waveform: Uint32Array
  /** R, G, B, each cols × 256. */
  parade: [Uint32Array, Uint32Array, Uint32Array]
  /** VS × VS (index = row × VS + col). */
  vector: Uint32Array
  /** Pixels counted. */
  count: number
}

const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))

/** Cb / Cr (BT.709, -0.5..0.5) of 0..1 RGB. */
export function chroma709(r: number, g: number, b: number): [number, number] {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return [(b - y) / 1.8556, (r - y) / 1.5748]
}

/** Vectorscope bin (col, row) of a 0..1 RGB colour (also where the colour targets are drawn). */
export function vectorBin(r: number, g: number, b: number): [number, number] {
  const [cb, cr] = chroma709(r, g, b)
  const col = Math.min(VS - 1, Math.max(0, Math.floor((cb + 0.5) * VS)))
  const row = Math.min(VS - 1, Math.max(0, Math.floor((0.5 - cr) * VS)))
  return [col, row]
}

/** Compute every scope from straight RGBA bytes (alpha ignored, like the opaque preview). */
export function computeScopes(data: Uint8ClampedArray | Uint8Array, w: number, h: number, cols = Math.min(256, w)): Scopes {
  if (!(w > 0 && h > 0) || data.length < w * h * 4) throw new Error('bad frame')
  const c = Math.max(1, Math.min(cols, w))
  const histogram: Scopes['histogram'] = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  const waveform = new Uint32Array(c * 256)
  const parade: Scopes['parade'] = [new Uint32Array(c * 256), new Uint32Array(c * 256), new Uint32Array(c * 256)]
  const vector = new Uint32Array(VS * VS)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const l = clampByte(0.2126 * r + 0.7152 * g + 0.0722 * b)
      histogram[0][r]++
      histogram[1][g]++
      histogram[2][b]++
      histogram[3][l]++
      const col = Math.min(c - 1, Math.floor((x * c) / w))
      waveform[l * c + col]++
      parade[0][r * c + col]++
      parade[1][g * c + col]++
      parade[2][b * c + col]++
      const [vc, vr] = vectorBin(r / 255, g / 255, b / 255)
      vector[vr * VS + vc]++
    }
  }
  return { w, h, histogram, cols: c, waveform, parade, vector, count: w * h }
}

/** Mean level (0..255) of one parade channel or the waveform (for summaries and tests). */
export function meanLevel(bins: Uint32Array, cols: number): number {
  let s = 0
  let n = 0
  for (let lv = 0; lv < 256; lv++)
    for (let x = 0; x < cols; x++) {
      const k = bins[lv * cols + x]
      s += k * lv
      n += k
    }
  return n ? s / n : 0
}

/** The fullest vectorscope bin (col, row). */
export function vectorPeak(vector: Uint32Array): [number, number] {
  let best = 0
  let at = 0
  for (let i = 0; i < vector.length; i++)
    if (vector[i] > best) {
      best = vector[i]
      at = i
    }
  return [at % VS, Math.floor(at / VS)]
}

/** The 100 % primary and secondary targets drawn on the vectorscope graticule. */
export const VECTOR_TARGETS: { label: string; rgb: [number, number, number] }[] = [
  { label: 'R', rgb: [1, 0, 0] },
  { label: 'Mg', rgb: [1, 0, 1] },
  { label: 'B', rgb: [0, 0, 1] },
  { label: 'Cy', rgb: [0, 1, 1] },
  { label: 'G', rgb: [0, 1, 0] },
  { label: 'Yl', rgb: [1, 1, 0] }
]
