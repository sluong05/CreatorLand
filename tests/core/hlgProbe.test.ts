import { describe, expect, it } from 'vitest'
import { gridYuv10, lutFromProbe, lutProbePicture, probeChromaSmooth } from '../../src/core/export/hlgProbe'

describe('HLG tone-map sampling picture', () => {
  it('maps grid points to code values (red = Cr, green = Y, blue = Cb)', () => {
    expect(gridYuv10(0, 0, 0)).toEqual([0, 0, 0])
    expect(gridYuv10(1, 1, 1)).toEqual([1023, 1023, 1023])
    expect(gridYuv10(0.5, 0.25, 0.75)).toEqual([256, 767, 512])
  })

  it('fills one block per grid point, red fastest, with matching 4:2:0 chroma', () => {
    const size = 3
    const pic = lutProbePicture(size)
    expect(pic.width % 2).toBe(0)
    expect(pic.height % 2).toBe(0)
    const W = pic.width
    const cw = W / 2
    const U = W * pic.height
    const V = U + cw * (pic.height / 2)
    // Grid point 5 = (r 2, g 1, b 0) → block (5, 0) of 6×6 px.
    const [y, u, v] = gridYuv10(1, 0.5, 0)
    expect(pic.data[3 * W + 5 * 6 + 3]).toBe(y)
    expect(pic.data[U + 1 * cw + 15 + 1]).toBe(u)
    expect(pic.data[V + 1 * cw + 15 + 1]).toBe(v)
    expect(pic.data.length).toBe(W * pic.height * 1.5)
  })

  it('reads the table back from block centres and refuses a picture that is not HLG', () => {
    const size = 3
    const pic = lutProbePicture(size)
    // A fake "drawing": red = Cr/4, green = Y/4, blue = Cb/4 of the probe's own codes.
    const W = pic.width
    const rgba = new Uint8Array(W * pic.height * 4)
    const cw = W / 2
    const U = W * pic.height
    const V = U + cw * (pic.height / 2)
    for (let y = 0; y < pic.height; y++) {
      for (let x = 0; x < W; x++) {
        const k = (y * W + x) * 4
        const c = (y >> 1) * cw + (x >> 1)
        rgba[k] = pic.data[V + c] >> 2
        rgba[k + 1] = pic.data[y * W + x] >> 2
        rgba[k + 2] = pic.data[U + c] >> 2
      }
    }
    // Black (Y 64, neutral chroma) doesn't read black: not HLG-looking → null.
    expect(lutFromProbe(rgba, W, size)).toBeNull()
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 1] < 20) rgba[i] = rgba[i + 1] = rgba[i + 2] = 0
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 1] > 200) rgba[i] = rgba[i + 1] = rgba[i + 2] = 255
    const t = lutFromProbe(rgba, W, size)!
    expect(t).not.toBeNull()
    // Grid point 5 = (Cr 1023, Y 512, Cb 0).
    expect([t[15], t[16], t[17]]).toEqual([255, 128, 0])
  })

  it('tells nearest from bilinear chroma upsampling', () => {
    const size = 9
    const pic = lutProbePicture(size)
    const W = pic.width
    const cw = W / 2
    const U = W * pic.height
    const V = U + cw * (pic.height / 2)
    // Draw Cr as red with nearest or (horizontal, left-sited) bilinear upsampling.
    const draw = (smooth: boolean) => {
      const rgba = new Uint8Array(W * pic.height * 4)
      for (let y = 0; y < pic.height; y++) {
        for (let x = 0; x < W; x++) {
          const row = V + (y >> 1) * cw
          const a = pic.data[row + (x >> 1)]
          const b = pic.data[row + Math.min(cw - 1, (x >> 1) + 1)]
          rgba[(y * W + x) * 4] = (smooth && x % 2 ? (a + b) / 2 : a) >> 2
        }
      }
      return rgba
    }
    expect(probeChromaSmooth(draw(false), W, size)).toBe(false)
    expect(probeChromaSmooth(draw(true), W, size)).toBe(true)
  })
})
