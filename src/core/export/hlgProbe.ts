/**
 * The HLG tone-map probe: a picture holding every point of a size³ grid of
 * 10-bit YUV code values, one BLOCK×BLOCK square each. The app encodes it
 * losslessly in the footage's own codec (main/export/manager.ts
 * `workerHlgProbe`), decodes and draws it exactly like the footage
 * (features/export/hdrLut.ts) and reads back how Chromium shows each code
 * value on an SDR canvas: a 3D LUT FFmpeg applies on the fast path
 * (main/export/direct.ts), so fast exports keep the preview's look.
 *
 * The table is indexed by the code values themselves (red = Cr, green = Y,
 * blue = Cb, each code/1023): FFmpeg relabels the YUV planes as RGB for
 * `lut3d`, so nothing is clipped or rounded before the table.
 */

export const HLG_LUT_SIZE = 33
/** Each grid value fills a BLOCK×BLOCK square so 4:2:0 chroma never mixes neighbours at the sampled pixel. */
export const PROBE_BLOCK = 6
export const PROBE_COLS = 192

/** Grid point (0..1 each) → 10-bit [Y, Cb, Cr]. */
export function gridYuv10(r: number, g: number, b: number): [number, number, number] {
  const q = (v: number) => Math.min(1023, Math.max(0, Math.round(v * 1023)))
  return [q(g), q(b), q(r)]
}

/** The I420P10 probe picture: grid value i (red fastest) fills block (i % COLS, i / COLS). */
export function lutProbePicture(size = HLG_LUT_SIZE): { width: number; height: number; data: Uint16Array } {
  const n = size ** 3
  const B = PROBE_BLOCK
  const width = PROBE_COLS * B
  const height = Math.ceil(n / PROBE_COLS) * B
  const cw = width / 2
  const ch = height / 2
  const data = new Uint16Array(width * height + 2 * cw * ch)
  data.fill(64, 0, width * height)
  data.fill(512, width * height)
  const U = width * height
  const V = U + cw * ch
  for (let i = 0; i < n; i++) {
    const [y, u, v] = gridYuv10((i % size) / (size - 1), (Math.floor(i / size) % size) / (size - 1), Math.floor(i / size / size) / (size - 1))
    const bx = (i % PROBE_COLS) * B
    const by = Math.floor(i / PROBE_COLS) * B
    for (let yy = by; yy < by + B; yy++) data.fill(y, yy * width + bx, yy * width + bx + B)
    for (let yy = by / 2; yy < (by + B) / 2; yy++) {
      data.fill(u, U + yy * cw + bx / 2, U + yy * cw + (bx + B) / 2)
      data.fill(v, V + yy * cw + bx / 2, V + yy * cw + (bx + B) / 2)
    }
  }
  return { width, height, data }
}

/**
 * Read the table back from the drawn probe (RGBA, `width` px wide): size³ RGB
 * bytes, red fastest. Null when it doesn't look like HLG was drawn (HLG black
 * must stay black and white bright), so the export renders frame by frame.
 */
export function lutFromProbe(rgba: Uint8ClampedArray | Uint8Array, width: number, size = HLG_LUT_SIZE): Uint8Array | null {
  const out = new Uint8Array(size ** 3 * 3)
  const mid = PROBE_BLOCK >> 1
  for (let i = 0; i < size ** 3; i++) {
    const k = ((Math.floor(i / PROBE_COLS) * PROBE_BLOCK + mid) * width + (i % PROBE_COLS) * PROBE_BLOCK + mid) * 4
    out[3 * i] = rgba[k]
    out[3 * i + 1] = rgba[k + 1]
    out[3 * i + 2] = rgba[k + 2]
  }
  const at = (y: number, cb: number, cr: number) => {
    const q = (n: number) => Math.round((n / 1023) * (size - 1))
    const i = 3 * (q(cr) + size * (q(y) + size * q(cb)))
    return [out[i], out[i + 1], out[i + 2]]
  }
  if (at(64, 512, 512).some((v) => v > 12) || at(940, 512, 512).some((v) => v < 180)) return null
  return out
}

/**
 * Whether the decoder path upsamples chroma smoothly (bilinear, like a GPU
 * sampling VideoToolbox's frames) rather than nearest (Chromium's software
 * path). Neighbouring probe blocks differ in Cr, so a block's last column
 * matches its centre only under nearest upsampling.
 */
export function probeChromaSmooth(rgba: Uint8ClampedArray | Uint8Array, width: number, size = HLG_LUT_SIZE): boolean {
  const mid = PROBE_BLOCK >> 1
  let diff = 0
  let n = 0
  for (let i = 0; i < size ** 3; i++) {
    if (i % PROBE_COLS === PROBE_COLS - 1 || i % size === size - 1) continue
    const row = (Math.floor(i / PROBE_COLS) * PROBE_BLOCK + mid) * width
    const x = (i % PROBE_COLS) * PROBE_BLOCK
    const c = (row + x + mid) * 4
    const e = (row + x + PROBE_BLOCK - 1) * 4
    for (let k = 0; k < 3; k++) diff += Math.abs(rgba[c + k] - rgba[e + k])
    n += 3
  }
  return diff / n > 1
}
