import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveFrame } from '@core/index'
import { cropDrag, resizeBox, rotateAngle, setAnimatable, snapMove, snapTargets, uncroppedBox } from '@core/composition/canvasEdit'
import type { LayerBox } from '@core/composition/resolve'
import type { VisualClip } from '@core/model/types'
import { baseProject, S, videoTrack } from './fixtures'

const box = (o: Partial<LayerBox> = {}): LayerBox => ({ cx: 500, cy: 300, width: 200, height: 100, rotation: 0, flipH: false, flipV: false, ...o })

describe('resizeBox', () => {
  it('drags the right edge from the left edge (free)', () => {
    const r = resizeBox({ box: box(), handle: { hx: 1, hy: 0 }, pointer: { x: 700, y: 300 }, proportional: false, fromCenter: false })
    expect(r.kx).toBeCloseTo(1.5)
    expect(r.ky).toBeCloseTo(1)
    expect(r.dcx).toBeCloseTo(50) // left edge stays at 400
    expect(r.dcy).toBeCloseTo(0)
  })
  it('corner drag keeps the aspect ratio and the opposite corner fixed', () => {
    const r = resizeBox({ box: box(), handle: { hx: 1, hy: 1 }, pointer: { x: 800, y: 360 }, proportional: true, fromCenter: false })
    expect(r.kx).toBeCloseTo(r.ky)
    expect(r.kx).toBeCloseTo(2) // max(400/200, 110/100)
    // top-left (400, 250) stays: new centre = (400 + 200, 250 + 100)
    expect(500 + r.dcx).toBeCloseTo(600)
    expect(300 + r.dcy).toBeCloseTo(350)
  })
  it('alt scales around the centre', () => {
    const r = resizeBox({ box: box(), handle: { hx: 1, hy: 0 }, pointer: { x: 650, y: 300 }, proportional: false, fromCenter: true })
    expect(r.kx).toBeCloseTo(1.5)
    expect(r.dcx).toBe(0)
  })
  it('works in the rotated frame of the layer', () => {
    // Rotated 90° clockwise: the local +x handle points down the canvas.
    const r = resizeBox({ box: box({ rotation: 90 }), handle: { hx: 1, hy: 0 }, pointer: { x: 500, y: 500 }, proportional: false, fromCenter: false })
    expect(r.kx).toBeCloseTo(1.5)
    expect(r.dcx).toBeCloseTo(0)
    expect(r.dcy).toBeCloseTo(50)
  })
})

describe('rotate and snapping', () => {
  it('rotates by the pointer angle, snapping with a step', () => {
    const b = box()
    expect(rotateAngle(b, 0, { x: 600, y: 300 }, { x: 500, y: 400 }, null)).toBeCloseTo(90)
    expect(rotateAngle(b, 0, { x: 600, y: 300 }, { x: 600, y: 330 }, 15)).toBe(15)
  })
  it('snaps a moved box to the canvas centre and reports guides', () => {
    const p = baseProject()
    addClip(p, { ...createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 }), duration: S(2) })
    const frame = resolveFrame(p, S(1))
    const t = snapTargets(frame, new Set([Object.keys(p.clips)[0]]))
    // Box centred at 955 -> moving by +2 puts its centre at 957; the canvas centre 960 is within 6px.
    const m = snapMove(box({ cx: 955, cy: 100 }), 2, 0, t, 6)
    expect(m.dx).toBeCloseTo(5)
    expect(m.guides).toContainEqual({ axis: 'x', pos: 960 })
    expect(snapMove(box({ cx: 955 }), 2, 0, null, 6).dx).toBe(2)
  })
})

describe('crop', () => {
  it('cropping the right edge keeps pixels in place under fit mode', () => {
    // A 1000×500 source fitted into 1920×1080 → 1920×960 box.
    const b = box({ cx: 960, cy: 540, width: 1920, height: 960 })
    const r = cropDrag({
      box: b,
      crop: { left: 0, top: 0, right: 0, bottom: 0 },
      srcW: 1000,
      srcH: 500,
      fit: 'fit',
      canvasW: 1920,
      canvasH: 1080,
      scaleX: 1,
      scaleY: 1,
      handle: { hx: 1, hy: 0 },
      pointer: { x: 1920 - 480, y: 540 } // drag right edge 480px (a quarter) inwards
    })
    expect(r.crop.right).toBeCloseTo(0.25)
    // Visible 750×500 refits to 1620×1080; to stay at 1.92 px/src px it must be 1440×960.
    expect(1620 * r.scaleX).toBeCloseTo(1440, 3)
    expect(1080 * r.scaleY).toBeCloseTo(960, 3)
    expect(r.dcx).toBeCloseTo(-240) // centre moves left by half the cut
  })
  it('respects horizontal flip (screen right edge = source left)', () => {
    const r = cropDrag({
      box: box({ flipH: true }),
      crop: { left: 0, top: 0, right: 0, bottom: 0 },
      srcW: 200,
      srcH: 100,
      fit: 'none',
      canvasW: 1920,
      canvasH: 1080,
      scaleX: 1,
      scaleY: 1,
      handle: { hx: 1, hy: 0 },
      pointer: { x: 550, y: 300 }
    })
    expect(r.crop.left).toBeCloseTo(0.25)
    expect(r.crop.right).toBe(0)
  })
  it('uncroppedBox recovers the full source rectangle', () => {
    const full = uncroppedBox(box({ cx: 450, width: 100 }), { left: 0, top: 0, right: 0.5, bottom: 0 })
    expect(full.width).toBeCloseTo(200)
    expect(full.cx).toBeCloseTo(500)
  })
})

describe('setAnimatable', () => {
  it('writes the static value, or a keyframe when the property is animated', () => {
    const p = baseProject()
    const c = addClip(p, { ...createClipForMedia(p.media.med_i, { trackId: videoTrack(p), start: 0 }), duration: S(2) }) as VisualClip
    setAnimatable(c, 'visual.transform.x', 0.3, 0)
    expect(c.visual.transform.x).toBe(0.3)
    c.keyframes['visual.transform.x'] = [{ id: 'k1', time: 0, value: 0.1, easing: 'linear' }]
    setAnimatable(c, 'visual.transform.x', 0.9, S(1))
    expect(c.visual.transform.x).toBe(0.3)
    expect(c.keyframes['visual.transform.x'].map((k) => k.value)).toEqual([0.1, 0.9])
  })
})
