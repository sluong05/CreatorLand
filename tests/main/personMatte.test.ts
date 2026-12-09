import { describe, expect, it } from 'vitest'
import type { MattingEngine } from '../../src/main/ai/engine'
import { limitShrink, matteBlobs, pasteMatte, PersonMatter, squareAround, type MatteBox } from '../../src/main/ai/personMatte'

const W = 320
const H = 180

/** Grey frame with a red "person" rectangle. */
function frame(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const f = new Uint8Array(W * H * 4).fill(90)
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) f.set([220, 30, 30, 255], (y * W + x) * 4)
  return f
}

function redMatte(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) out[i] = rgba[i * 4] > 150 && rgba[i * 4 + 1] < 110 ? 255 : 0
  return out
}

/**
 * Behaves like MODNet on wide tennis shots: a small person in a full frame is
 * found only on some frames, but always when the input is a crop around them.
 */
function portraitModel(fullFrameHits: (call: number) => boolean): MattingEngine & { fullCalls: number } {
  const e = {
    fullCalls: 0,
    async matte(rgba: Uint8Array, w: number, h: number) {
      if (w === W && h === H) {
        const hit = fullFrameHits(e.fullCalls++)
        return hit ? redMatte(rgba, w, h) : new Uint8Array(w * h)
      }
      return redMatte(rgba, w, h)
    }
  }
  return e
}

const count = (a: Uint8Array) => a.reduce((s, v) => s + (v >= 128 ? 1 : 0), 0)

describe('person-focused matting', () => {
  it('finds blobs and ignores specks', () => {
    const a = new Uint8Array(W * H)
    for (let y = 40; y < 100; y++) for (let x = 50; x < 70; x++) a[y * W + x] = 255
    a[10 * W + 300] = 255
    const blobs = matteBlobs(a, W, H, 20, 1)
    expect(blobs).toHaveLength(1)
    expect(blobs[0]).toMatchObject({ x0: 50, y0: 40, x1: 70, y1: 100, area: 1200 })
  })

  it('crops a padded square inside the frame', () => {
    const box: MatteBox = { x0: 300, y0: 100, x1: 318, y1: 170, area: 1 }
    const c = squareAround(box, W, H, 0.35)
    expect(c.side).toBe(Math.round(70 * 1.7))
    expect(c.x + c.side).toBeLessThanOrEqual(W)
    expect(c.y + c.side).toBeLessThanOrEqual(H)
    expect(c.x).toBeLessThanOrEqual(300)
  })

  it('feathers crop borders into the frame matte and never lowers it', () => {
    const dst = new Uint8Array(20 * 20).fill(100)
    pasteMatte(dst, 20, new Uint8Array(10 * 10).fill(255), 5, 5, 10, 3)
    expect(dst[0]).toBe(100) // outside
    expect(dst[10 * 20 + 10]).toBe(255) // centre
    const edge = dst[5 * 20 + 10] // crop edge: still mostly the old value
    expect(edge).toBe(100)
    expect(dst[6 * 20 + 10]).toBeGreaterThan(100)
    expect(dst[6 * 20 + 10]).toBeLessThan(255)
    pasteMatte(dst, 20, new Uint8Array(10 * 10), 5, 5, 10, 3)
    expect(dst[10 * 20 + 10]).toBe(255) // max: an empty crop doesn't erase
  })

  it('a box loses at most a little per frame but follows movement and growth freely', () => {
    const prev: MatteBox = { x0: 100, y0: 50, x1: 140, y1: 150, area: 4000 }
    // Only the legs were found: the top edge may only come down by 3% of the height.
    const legs = limitShrink(prev, { x0: 105, y0: 110, x1: 138, y1: 150, area: 1000 }, 0.03)
    expect(legs.y0).toBeCloseTo(53)
    expect(legs.y1).toBe(150)
    // Running right: the box moves with the person.
    const ran = limitShrink(prev, { x0: 130, y0: 50, x1: 170, y1: 150, area: 4000 }, 0.03)
    expect(ran).toMatchObject({ x0: 130, x1: 170 })
    // Growing is immediate.
    expect(limitShrink(prev, { x0: 80, y0: 30, x1: 160, y1: 170, area: 9000 }, 0.03)).toMatchObject({ x0: 80, y0: 30, x1: 160, y1: 170 })
  })

  it('keeps a small, moving person that the full-frame pass keeps missing', async () => {
    // Full-frame pass finds them only on the very first frame.
    const engine = portraitModel((call) => call === 0)
    const matter = new PersonMatter(engine, { keepFrames: 10})
    let old = 0
    for (let i = 0; i < 30; i++) {
      const x = 40 + i * 6
      const f = frame(x, 60, x + 16, 120) // 60 px tall in a 180 px frame
      const a = await matter.matte(f, W, H)
      if (i > 0) old += count(await portraitModel(() => false).matte(f, W, H))
      // Every frame: the whole person, and nothing else.
      expect(count(a), `frame ${i}`).toBe(16 * 60)
      expect(a[90 * W + x + 8]).toBe(255)
    }
    expect(old).toBe(0)
    expect(matter.people).toHaveLength(1)
    // One full-frame pass and one crop per frame.
    expect(matter.runs).toBe(60)
  })

  it('holds the box through frames where the person is not found, then picks them up again', async () => {
    const engine = portraitModel((call) => call === 0)
    const matter = new PersonMatter(engine, { keepFrames: 5})
    await matter.matte(frame(100, 60, 116, 120), W, H)
    // Three frames where nobody is visible (person behind something).
    for (let i = 0; i < 3; i++) expect(count(await matter.matte(frame(0, 0, 0, 0), W, H))).toBe(0)
    expect(matter.people).toHaveLength(1)
    expect(count(await matter.matte(frame(104, 60, 120, 120), W, H))).toBe(16 * 60)
    // Gone for longer than keepFrames: the track is dropped.
    for (let i = 0; i < 7; i++) await matter.matte(frame(0, 0, 0, 0), W, H)
    expect(matter.people).toHaveLength(0)
  })

  it('uses the full-frame matte for close-ups (a crop would cut the person off)', async () => {
    const engine = portraitModel(() => true)
    const matter = new PersonMatter(engine)
    const a = await matter.matte(frame(20, 10, 300, 175), W, H) // fills the frame
    expect(count(a)).toBe(280 * 165)
    expect(engine.fullCalls).toBe(1)
  })

  it('follows two people', async () => {
    const engine = portraitModel((call) => call === 0)
    const matter = new PersonMatter(engine)
    const two = (dx: number) => {
      const f = frame(30 + dx, 70, 46 + dx, 130)
      for (let y = 20; y < 50; y++) for (let x = 250 - dx; x < 258 - dx; x++) f.set([220, 30, 30, 255], (y * W + x) * 4)
      return f
    }
    for (let i = 0; i < 6; i++) expect(count(await matter.matte(two(i * 4), W, H))).toBe(16 * 60 + 8 * 30)
    expect(matter.people).toHaveLength(2)
  })

  it('never loses what the full-frame pass found when a crop does worse', async () => {
    // A model that finds the person in the full frame but not in the crop.
    const engine: MattingEngine = { matte: async (rgba, w, h) => (w === W && h === H ? redMatte(rgba, w, h) : new Uint8Array(w * h)) }
    const matter = new PersonMatter(engine)
    for (let i = 0; i < 4; i++) expect(count(await matter.matte(frame(100 + i * 3, 60, 116 + i * 3, 120), W, H))).toBe(16 * 60)
  })

  it('forgets people at a cut to another shot', async () => {
    const engine = portraitModel((call) => call === 0)
    const matter = new PersonMatter(engine, { keepFrames: 30 })
    await matter.matte(frame(100, 60, 116, 120), W, H)
    expect(matter.people).toHaveLength(1)
    const other = new Uint8Array(W * H * 4).fill(230) // a bright shot, nobody in it
    await matter.matte(other, W, H)
    expect(matter.people).toHaveLength(0)
  })
})
