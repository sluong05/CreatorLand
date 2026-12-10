import { describe, expect, it } from 'vitest'
import { applyLookCpu, lookDithers, type Look } from '@core/effects/look'
import { MULTIPASS } from '@core/effects/blur'
import { addClip, createClipForMedia, resolveFrame, type VideoClip } from '@core/index'
import { plainBaseProblem } from '@core/export/directPlan'
import { S, baseProject, videoTrack } from './fixtures'

const W = 40
const H = 40

/** Straight RGBA bytes: white opaque 20×20 square in the middle, the rest transparent pure green (keyed background). */
function keyed(): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const inside = x >= 10 && x < 30 && y >= 10 && y < 30
      d[i] = inside ? 255 : 0
      d[i + 1] = 255
      d[i + 2] = inside ? 255 : 0
      d[i + 3] = inside ? 255 : 0
    }
  return d
}

const look = (choke: number, feather: number): Look => ({ lut: null, lutMix: 0, effects: [{ type: 'matte-refine', P: [choke / H, feather / H] }], time: 0 })
const alphaRow = (d: Uint8ClampedArray, y: number) => Array.from({ length: W }, (_, x) => d[(y * W + x) * 4 + 3])
const opaqueWidth = (d: Uint8ClampedArray, y = 20) => alphaRow(d, y).filter((a) => a >= 128).length

describe('cutout edge refinement (MK-013)', () => {
  it('choke 2 px shrinks the edge; −2 px grows it with the subject colour, not the keyed green', () => {
    const shrink = keyed()
    applyLookCpu(shrink, W, H, look(2, 0))
    expect(opaqueWidth(shrink)).toBe(16)
    expect(opaqueWidth(shrink, 11)).toBe(0) // the top 2 rows are gone too
    const grow = keyed()
    applyLookCpu(grow, W, H, look(-2, 0))
    expect(opaqueWidth(grow)).toBe(24)
    const i = (20 * W + 8) * 4 // grown pixel
    expect([grow[i], grow[i + 1], grow[i + 2], grow[i + 3]]).toEqual([255, 255, 255, 255])
  })

  it('removes a 1 px green fringe with a 2 px choke', () => {
    const d = keyed()
    // A 1 px green-ish fringe ring around the square (half transparent).
    for (let y = 9; y <= 30; y++)
      for (let x = 9; x <= 30; x++) {
        if (x > 9 && x < 30 && y > 9 && y < 30) continue
        const i = (y * W + x) * 4
        d[i] = 60
        d[i + 1] = 220
        d[i + 2] = 60
        d[i + 3] = 160
      }
    applyLookCpu(d, W, H, look(2, 0))
    let greenish = 0
    for (let i = 0; i < W * H * 4; i += 4) if (d[i + 3] > 0 && d[i + 1] - d[i] > 60) greenish++
    expect(greenish).toBe(0)
  })

  it('feather softens the edge into a ramp without green bleeding into it', () => {
    const d = keyed()
    applyLookCpu(d, W, H, look(0, 2))
    const row = alphaRow(d, 20)
    // Monotonic ramp across the left edge, ~half at the edge.
    expect(row[6]).toBeLessThan(row[8])
    expect(row[8]).toBeLessThan(row[10])
    expect(row[12]).toBeGreaterThan(row[10])
    expect(Math.abs(row[9] + row[10] - 255)).toBeLessThan(40)
    for (let x = 5; x < 15; x++) {
      const i = (20 * W + x) * 4
      if (d[i + 3] > 10) expect(d[i + 1] - d[i]).toBeLessThan(10)
    }
    // No dithering: it only reshapes alpha.
    expect(lookDithers(look(0, 2))).toBe(false)
  })

  it('neutral settings are an exact copy; the planner scales with the layer size', () => {
    const d = keyed()
    const ref = keyed()
    applyLookCpu(d, W, H, look(0, 0))
    expect(Array.from(d)).toEqual(Array.from(ref))
    // Same fraction of the height on a layer twice as tall = twice the pixels.
    const p1 = MULTIPASS['matte-refine']([2 / 40, 0], 40, 40, 0)
    const p2 = MULTIPASS['matte-refine']([2 / 40, 0], 80, 80, 0)
    expect(p1[0].P[0]).toBe(2)
    expect(p2[0].P[0]).toBe(4)
  })

  it('resolve exposes the refinement on video/image layers and the fast export leaves them to the app renderer', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
    expect(resolveFrame(p, S(1)).layers[0].matte).toBeUndefined()
    ;(p.clips[v.id] as VideoClip).visual.matte = { choke: 3, feather: 1.5 }
    const f = resolveFrame(p, S(1))
    expect(f.layers[0].matte).toEqual({ choke: 3, feather: 1.5 })
    expect(plainBaseProblem(f.layers[0], f)).toMatch(/edge/)
    ;(p.clips[v.id] as VideoClip).visual.matte = { choke: 0, feather: 0 }
    expect(resolveFrame(p, S(1)).layers[0].matte).toBeUndefined()
  })
})
