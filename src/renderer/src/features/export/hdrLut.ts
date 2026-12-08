/**
 * How this Chromium shows HLG (HDR) footage on an SDR canvas, as a 3D LUT.
 *
 * The preview and the frame-by-frame export draw HLG video frames on a 2D
 * canvas and Chromium tone-maps them to sRGB. The FFmpeg fast path can't call
 * Chromium, so the export worker samples that mapping once: a size³ grid of
 * 10-bit YUV code values (see gridYuv10) is wrapped in a VideoFrame tagged
 * HLG / BT.2020 and drawn on a canvas, exactly like a decoded frame. FFmpeg
 * applies the table to the footage's code values with `lut3d`
 * (main/export/direct.ts), so fast exports keep the preview's look on any
 * machine (tests/e2e/gpuexport.e2e.cjs checks it against the frame-by-frame
 * export: ~48 dB PSNR on in-gamut HLG test footage).
 *
 * Out-of-gamut codes (negative R'G'B', e.g. a naively converted test pattern)
 * are drawn differently by Chromium's video element and by VideoFrames built
 * from memory, so the table only matches camera footage, which never has them.
 */

export const HDR_LUT_SIZE = 33
/** Each grid value fills a BLOCK×BLOCK square so 4:2:0 chroma never mixes neighbours at the sampled pixel. */
const BLOCK = 6
const COLS = 192

/**
 * Grid point → 10-bit YUV code values. The table is indexed by the footage's
 * code values themselves (red = Cr, green = Y, blue = Cb, each code/1023):
 * FFmpeg relabels the YUV planes as RGB for `lut3d` (main/export/direct.ts),
 * so nothing is clipped or rounded before the table, super-whites included.
 */
export function gridYuv10(r: number, g: number, b: number): [number, number, number] {
  const q = (v: number) => Math.min(1023, Math.max(0, Math.round(v * 1023)))
  return [q(g), q(b), q(r)]
}

/** The I420P10 test picture: grid value i (red fastest) fills block (i % COLS, i / COLS). */
export function lutProbePicture(size: number): { width: number; height: number; data: Uint16Array } {
  const n = size ** 3
  const width = COLS * BLOCK
  const height = Math.ceil(n / COLS) * BLOCK
  const cw = width / 2
  const ch = height / 2
  const data = new Uint16Array(width * height + 2 * cw * ch)
  data.fill(64, 0, width * height)
  data.fill(512, width * height)
  const U = width * height
  const V = U + cw * ch
  for (let i = 0; i < n; i++) {
    const [y, u, v] = gridYuv10((i % size) / (size - 1), (Math.floor(i / size) % size) / (size - 1), Math.floor(i / size / size) / (size - 1))
    const bx = (i % COLS) * BLOCK
    const by = Math.floor(i / COLS) * BLOCK
    for (let yy = by; yy < by + BLOCK; yy++) data.fill(y, yy * width + bx, yy * width + bx + BLOCK)
    for (let yy = by / 2; yy < (by + BLOCK) / 2; yy++) {
      data.fill(u, U + yy * cw + bx / 2, U + yy * cw + (bx + BLOCK) / 2)
      data.fill(v, V + yy * cw + bx / 2, V + yy * cw + (bx + BLOCK) / 2)
    }
  }
  return { width, height, data }
}

/**
 * Sample Chromium's HLG → SDR mapping (size³ RGB bytes, red fastest), or null
 * when this Chromium can't make 10-bit HLG frames (the export then renders HLG
 * footage frame by frame, as before).
 */
export function sampleHlgLut(size = HDR_LUT_SIZE): Uint8Array | null {
  const pic = lutProbePicture(size)
  let frame: VideoFrame | null = null
  try {
    frame = new VideoFrame(pic.data, {
      format: 'I420P10' as VideoPixelFormat,
      codedWidth: pic.width,
      codedHeight: pic.height,
      timestamp: 0,
      colorSpace: { primaries: 'bt2020', transfer: 'hlg', matrix: 'bt2020-ncl', fullRange: false } as unknown as VideoColorSpaceInit
    })
    const canvas = new OffscreenCanvas(pic.width, pic.height)
    const c = canvas.getContext('2d', { willReadFrequently: true })
    if (!c) return null
    c.drawImage(frame, 0, 0)
    const px = c.getImageData(0, 0, pic.width, pic.height).data
    const out = new Uint8Array(size ** 3 * 3)
    const mid = BLOCK >> 1
    for (let i = 0; i < size ** 3; i++) {
      const k = (((Math.floor(i / COLS) * BLOCK + mid) * pic.width) + (i % COLS) * BLOCK + mid) * 4
      out[3 * i] = px[k]
      out[3 * i + 1] = px[k + 1]
      out[3 * i + 2] = px[k + 2]
    }
    // Sanity: HLG black must come out black and HLG white bright; anything else means this
    // Chromium didn't draw the frame (the export then stays frame by frame).
    const at = (y: number, cb: number, cr: number) => {
      const k = (n: number) => Math.round((n / 1023) * (size - 1))
      const i = 3 * (k(cr) + size * (k(y) + size * k(cb)))
      return [out[i], out[i + 1], out[i + 2]]
    }
    if (at(64, 512, 512).some((v) => v > 12) || at(940, 512, 512).some((v) => v < 180)) return null
    return out
  } catch (err) {
    console.warn('[export] could not sample HLG tone mapping:', err)
    return null
  } finally {
    frame?.close()
  }
}
