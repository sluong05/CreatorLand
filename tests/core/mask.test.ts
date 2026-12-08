import { describe, expect, it } from 'vitest'
import {
  addClip,
  appendPoint,
  canvasToMaskUnit,
  clearPath,
  coverageFromDistance,
  createClipForMedia,
  deletePoint,
  featherCoverage,
  flattenPath,
  insertPoint,
  isPathAnimated,
  layerToMaskUnit,
  maskUnitPath,
  maskUnitToCanvas,
  maskUnitToLayer,
  maskWithDefaults,
  migrateProject,
  pathKeyTimes,
  pathToLayer,
  penPath,
  planMaskGrid,
  pointInPath,
  pointPath,
  pointsAt,
  removePathKeysAt,
  resolveFrame,
  setPoints,
  signedDistance,
  starVertices,
  toggleKeyframes,
  togglePathKeyframe,
  toggleSmooth,
  validateProject,
  type ImageClip,
  type MaskPoint,
  type Project
} from '@core/index'
import { S, baseProject, videoTrack } from './fixtures'

const pt = (x: number, y: number): MaskPoint => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0 })

function withImage(): { p: Project; img: ImageClip } {
  const p = baseProject()
  const img = addClip(p, createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 })) as ImageClip
  return { p, img }
}

/** Brute-force rasterize a layer-px path at w×h (4×4 supersampled), like a canvas fill. */
function rasterize(cmds: ReturnType<typeof pathToLayer>, w: number, h: number, pad = 0, scale = 1): Uint8Array {
  const polys = flattenPath(cmds, 24)
  const gw = Math.round(w * scale) + 2 * pad
  const gh = Math.round(h * scale) + 2 * pad
  const out = new Uint8Array(gw * gh)
  for (let y = 0; y < gh; y++)
    for (let x = 0; x < gw; x++) {
      let n = 0
      for (let sy = 0; sy < 4; sy++)
        for (let sx = 0; sx < 4; sx++) if (pointInPath(polys, (x - pad + (sx + 0.5) / 4) / scale, (y - pad + (sy + 0.5) / 4) / scale)) n++
      out[y * gw + x] = Math.round((n / 16) * 255)
    }
  return out
}

describe('mask shapes', () => {
  it('fills defaults for masks saved before the new shapes', () => {
    const m = maskWithDefaults({ shape: 'rectangle', centerX: 0.5, centerY: 0.5, width: 0.5, height: 0.5, rotation: 0, feather: 0, roundness: 0, invert: false })
    expect(m).toMatchObject({ expansion: 0, sides: 5, points: [], closed: false })
    const doc = baseProject() as unknown as Record<string, any>
    const id = Object.keys(doc.clips)[0]
    if (id && doc.clips[id].visual) {
      delete doc.clips[id].visual.mask.expansion
      const p = migrateProject(JSON.parse(JSON.stringify(doc)))
      expect((p.clips[id] as ImageClip).visual.mask.expansion).toBe(0)
    }
  })

  it('maps unit space through center / size / rotation and back', () => {
    const m = { ...maskWithDefaults({ shape: 'pen', centerX: 0.4, centerY: 0.6, width: 0.5, height: 0.8, rotation: 30, feather: 0, roundness: 0, invert: false }) }
    const p = maskUnitToLayer(m, 1920, 1080, 0.2, 0.9)
    const back = layerToMaskUnit(m, 1920, 1080, p.x, p.y)
    expect(back.x).toBeCloseTo(0.2, 9)
    expect(back.y).toBeCloseTo(0.9, 9)
    // Center of the unit box is the mask center.
    expect(maskUnitToLayer(m, 1920, 1080, 0.5, 0.5)).toEqual({ x: 0.4 * 1920, y: 0.6 * 1080 })
    // Canvas round trip through a rotated, flipped layer box.
    const box = { cx: 700, cy: 400, width: 640, height: 360, rotation: -20, flipH: true, flipV: false }
    const c = maskUnitToCanvas(box, m, 0.1, 0.3)
    const u = canvasToMaskUnit(box, m, c.x, c.y)
    expect(u.x).toBeCloseTo(0.1, 9)
    expect(u.y).toBeCloseTo(0.3, 9)
  })

  it('builds stars / polygons with the requested point count, first point up', () => {
    const s = starVertices(5, 0.4, true)
    expect(s).toHaveLength(10)
    expect(s[0].x).toBeCloseTo(0.5)
    expect(s[0].y).toBeCloseTo(0)
    expect(Math.hypot(s[1].x - 0.5, s[1].y - 0.5)).toBeCloseTo(0.2)
    expect(starVertices(6, 1, false)).toHaveLength(6)
    expect(starVertices(100, 1, false)).toHaveLength(24)
  })

  it('star, polygon, heart and pen paths cover their centre and not the box corners', () => {
    const base = { centerX: 0.5, centerY: 0.5, width: 1, height: 1, rotation: 0, feather: 0, roundness: 0, invert: false }
    const pen = [pt(0.2, 0.2), pt(0.8, 0.2), pt(0.8, 0.8), pt(0.2, 0.8)]
    for (const shape of ['star', 'polygon', 'heart', 'pen'] as const) {
      const m = maskWithDefaults({ ...base, shape, points: pen })
      const polys = flattenPath(maskUnitPath(m))
      expect(pointInPath(polys, 0.5, 0.55), shape).toBe(true)
      expect(pointInPath(polys, 0.02, 0.98), shape).toBe(false)
    }
    // Pen with bezier handles bulges outward past the straight edge.
    const curvy = [pt(0.2, 0.2), { ...pt(0.8, 0.5), inX: 0, inY: -0.3, outX: 0, outY: 0.3 }, pt(0.2, 0.8)]
    const straight = flattenPath(penPath([pt(0.2, 0.2), pt(0.8, 0.5), pt(0.2, 0.8)]))
    const bent = flattenPath(penPath(curvy))
    expect(pointInPath(straight, 0.75, 0.62)).toBe(false)
    expect(pointInPath(bent, 0.75, 0.62)).toBe(true)
    // Open path (while drawing) has no closing segment.
    expect(penPath(curvy, false).some((c) => c.op === 'Z')).toBe(false)
  })
})

describe('mask distance field', () => {
  it('gives exact distances for a disc and matches the analytic feather ramp', () => {
    const w = 120
    const h = 80
    const m = maskWithDefaults({ shape: 'pen', centerX: 0.5, centerY: 0.5, width: 1, height: 1, rotation: 0, feather: 0, roundness: 0, invert: false })
    // A circle of radius 25 px built from 4 beziers.
    const k = 0.5523
    const r = 25
    const cx = 60
    const cy = 40
    const cmds = [
      { op: 'M' as const, x: cx + r, y: cy },
      { op: 'C' as const, c1x: cx + r, c1y: cy + k * r, c2x: cx + k * r, c2y: cy + r, x: cx, y: cy + r },
      { op: 'C' as const, c1x: cx - k * r, c1y: cy + r, c2x: cx - r, c2y: cy + k * r, x: cx - r, y: cy },
      { op: 'C' as const, c1x: cx - r, c1y: cy - k * r, c2x: cx - k * r, c2y: cy - r, x: cx, y: cy - r },
      { op: 'C' as const, c1x: cx + k * r, c1y: cy - r, c2x: cx + r, c2y: cy - k * r, x: cx + r, y: cy },
      { op: 'Z' as const }
    ]
    void m
    const featherPx = 12
    const g = planMaskGrid(w, h, featherPx, 0)
    const alpha = rasterize(cmds, w, h, g.pad, g.scale)
    const sd = signedDistance(alpha, g.gridW, g.gridH)
    const cov = coverageFromDistance(sd, g, w, h, featherPx, 0)
    let worst = 0
    let worstD = 0
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r
        const want = featherCoverage(d, featherPx) * 255
        worst = Math.max(worst, Math.abs(cov[y * w + x] - want))
        if (Math.abs(d) < 20) worstD = Math.max(worstD, Math.abs(sd[(y + g.pad) * g.gridW + x + g.pad] - d))
      }
    // Distances within ~half a pixel of the true circle; the feathered ramp
    // (slope 1.5/feather) therefore within ~0.6 px × 32/px of the analytic one.
    expect(worstD).toBeLessThan(0.6)
    expect(worst).toBeLessThan(20)
    // Expansion grows the shape by that many px.
    const grown = coverageFromDistance(sd, g, w, h, 1, 10)
    expect(grown[40 * w + (60 + 33)]).toBe(255)
    expect(grown[40 * w + (60 + 37)]).toBe(0)
    const shrunk = coverageFromDistance(sd, g, w, h, 1, -10)
    expect(shrunk[40 * w + (60 + 13)]).toBe(255)
    expect(shrunk[40 * w + (60 + 17)]).toBe(0)
  })

  it('downsamples big layers to a bounded grid', () => {
    const g = planMaskGrid(3840, 2160, 0, 0)
    expect(g.innerW * g.innerH).toBeLessThanOrEqual(530_000)
    expect(g.pad).toBeGreaterThanOrEqual(2)
    const g2 = planMaskGrid(1000, 1000, 200, -100)
    expect(g2.pad).toBeGreaterThan(Math.ceil(300 * g2.scale))
  })
})

describe('pen mask editing and path keyframes', () => {
  it('keys the whole path, morphs between keys and keeps keys when anchors are added / removed', () => {
    const { p, img } = withImage()
    img.visual.mask.shape = 'pen'
    for (const q of [pt(0.2, 0.2), pt(0.8, 0.2), pt(0.5, 0.8)]) appendPoint(img, q)
    expect(isPathAnimated(img)).toBe(false)
    expect(togglePathKeyframe(img, S(0))).toBe(true)
    expect(Object.keys(img.keyframes)).toHaveLength(18)
    // Move the path at 2s: a second key for every coordinate.
    const moved = pointsAt(img, S(2)).map((q) => ({ ...q, y: q.y + 0.1 }))
    setPoints(img, moved, S(2))
    expect(pathKeyTimes(img)).toEqual([S(0), S(2)])
    expect(pointsAt(img, S(1))[2].y).toBeCloseTo(0.85)
    // The resolver hands the morphing points to the renderer.
    const layer = resolveFrame(p, S(1)).layers.find((l) => l.clipId === img.id)!
    expect(layer.mask.points?.[0].y).toBeCloseTo(0.25)
    // Adding an anchor keys it at both times; others are untouched.
    insertPoint(img, 1, pt(0.5, 0.1))
    expect(img.visual.mask.points).toHaveLength(4)
    expect(img.keyframes[pointPath(3, 'y')].map((k) => k.value)).toEqual([0.8, expect.closeTo(0.9)])
    expect(img.keyframes[pointPath(1, 'x')]).toHaveLength(2)
    appendPoint(img, pt(0.1, 0.5))
    expect(img.keyframes[pointPath(4, 'x')]).toHaveLength(2)
    deletePoint(img, 1)
    expect(img.visual.mask.points).toHaveLength(4)
    expect(img.keyframes[pointPath(4, 'x')]).toBeUndefined()
    expect(img.keyframes[pointPath(2, 'y')].map((k) => k.value)).toEqual([0.8, expect.closeTo(0.9)])
    expect(validateProject(p)).toEqual([])
    // Removing the last key time leaves the static path where it was shown.
    removePathKeysAt(img, S(0))
    removePathKeysAt(img, S(2))
    expect(isPathAnimated(img)).toBe(false)
    expect(img.visual.mask.points![2].y).toBeCloseTo(0.9)
    clearPath(img)
    expect(img.visual.mask.points).toEqual([])
  })

  it('works with the generic keyframe diamond (toggleKeyframes on all coordinate paths)', () => {
    const { p, img } = withImage()
    img.visual.mask.shape = 'pen'
    for (const q of [pt(0.2, 0.2), pt(0.8, 0.2), pt(0.5, 0.8)]) appendPoint(img, q)
    const paths = [0, 1, 2].flatMap((i) => (['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const).map((k) => pointPath(i, k)))
    expect(toggleKeyframes(p, img.id, paths, S(1))).toBe(true)
    expect(pathKeyTimes(img)).toEqual([S(1)])
    expect(toggleKeyframes(p, img.id, paths, S(1))).toBe(false)
    expect(isPathAnimated(img)).toBe(false)
  })

  it('toggles anchors between sharp and smooth', () => {
    const pts = [pt(0, 0), pt(1, 0), pt(1, 1)]
    const s = toggleSmooth(pts, 1)
    expect(s[1].outX ** 2 + s[1].outY ** 2).toBeGreaterThan(0)
    expect(s[1].inX).toBeCloseTo(-s[1].outX)
    expect(toggleSmooth(s, 1)[1]).toEqual(pt(1, 0))
  })
})
