/**
 * Drawing side of the temporal effects decided in core/composition/temporal.ts:
 * blending source frames (smooth slow-mo, speed blur) and averaging a layer
 * over its motion-blur shutter samples. Shared by preview and export.
 *
 * Accumulation happens in float16 canvases with 'lighter' and integer weights
 * out of 255 (from core), so the average is exact: no darkening, no banding.
 */
import { quantizeWeights } from '@core/composition/temporal'

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  return Object.assign(document.createElement('canvas'), { width: w, height: h })
}

function context(canvas: AnyCanvas, float: boolean): Ctx2D {
  // colorType is newer than the bundled DOM typings.
  const opts = (float ? { colorType: 'float16' } : {}) as CanvasRenderingContext2DSettings
  return (canvas as HTMLCanvasElement).getContext('2d', opts) as Ctx2D
}

/** Reusable scratch canvases, keyed by purpose. */
export class Scratch {
  private map = new Map<string, { canvas: AnyCanvas; ctx: Ctx2D; used: number }>()
  private tick = 0

  get(key: string, w: number, h: number, float: boolean): Ctx2D {
    w = Math.max(1, Math.round(w))
    h = Math.max(1, Math.round(h))
    let e = this.map.get(key)
    if (!e) {
      const canvas = makeCanvas(w, h)
      e = { canvas, ctx: context(canvas, float), used: 0 }
      this.map.set(key, e)
    } else if (e.canvas.width !== w || e.canvas.height !== h) {
      e.canvas.width = w
      e.canvas.height = h
    }
    e.used = ++this.tick
    const c = e.ctx
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.globalAlpha = 1
    c.globalCompositeOperation = 'source-over'
    c.filter = 'none'
    c.imageSmoothingEnabled = true
    c.imageSmoothingQuality = 'high'
    return c
  }

  /** Drop canvases not used in the last `keep` requests. */
  prune(keep = 64): void {
    for (const [k, e] of this.map) if (this.tick - e.used > keep) this.map.delete(k)
  }

  clear(): void {
    this.map.clear()
  }
}

export interface MixImage {
  image: CanvasImageSource
  weight: number
  /** Shift (fractions of the frame) that lines this frame up with the others (stabilized clips). */
  offset?: { x: number; y: number }
}

/**
 * Weighted average of source frames into a float16 canvas of w×h (each image
 * scaled to fill it). Missing frames: pass only the available ones, the
 * weights are re-normalised. Returns the canvas, or null when nothing is given.
 */
export function blendFrames(scratch: Scratch, key: string, w: number, h: number, images: MixImage[]): AnyCanvas | null {
  if (!images.length) return null
  const c = scratch.get(`mix:${key}`, w, h, true)
  c.clearRect(0, 0, c.canvas.width, c.canvas.height)
  c.globalCompositeOperation = 'lighter'
  const ws = quantizeWeights(images.map((m) => m.weight))
  images.forEach((m, i) => {
    if (!ws[i]) return
    c.globalAlpha = ws[i] / 255
    const ox = (m.offset?.x ?? 0) * c.canvas.width
    const oy = (m.offset?.y ?? 0) * c.canvas.height
    c.drawImage(m.image, ox, oy, c.canvas.width, c.canvas.height)
  })
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'
  return c.canvas
}
