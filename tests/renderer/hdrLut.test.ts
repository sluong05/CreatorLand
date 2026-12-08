import { describe, expect, it } from 'vitest'
import { gridYuv10, lutProbePicture } from '../../src/renderer/src/features/export/hdrLut'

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
})
