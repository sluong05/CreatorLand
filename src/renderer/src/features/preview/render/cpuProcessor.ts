/**
 * CPU fallback for the per-layer pixel pass, used when WebGL2 is unavailable
 * (blocklisted GPU, headless CI). Mirrors the shader in layerProcessor.ts
 * formula for formula, so results match within rounding. Slower (JS loop over
 * the layer's on-screen pixels) but keeps every feature working.
 */
import { applyLookCpu, baseLuts, chainIsEmpty } from '@core/effects/look'
import { sampleLut } from '@core/effects/lut'
import { applyGradePixel } from '@core/effects/colorGrade'
import { adjustPixel, adjustValues } from '@core/effects/adjust'
import { type PixelProcessor, type ProcessParams, type ProcessResult } from './layerProcessor'
import { maskPlan } from './maskRaster'

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const cb = (r: number, g: number, b: number) => -0.168736 * r - 0.331264 * g + 0.5 * b
const cr = (r: number, g: number, b: number) => 0.5 * r - 0.418688 * g - 0.081312 * b

function sdRoundBox(px: number, py: number, bx: number, by: number, r: number): number {
  const qx = Math.abs(px) - bx + r
  const qy = Math.abs(py) - by + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}
function coverage(sd: number, feather: number): number {
  const f = Math.max(feather, 1)
  return 1 - smoothstep(-f * 0.5, f * 0.5, sd)
}
function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [0, 1, 0]
  const n = parseInt(m[1], 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export class CpuProcessor implements PixelProcessor {
  readonly kind = 'cpu' as const
  readonly canvas: OffscreenCanvas | HTMLCanvasElement
  private ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

  constructor() {
    this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(16, 16) : document.createElement('canvas')
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
  }

  process(source: CanvasImageSource, srcW: number, srcH: number, outW: number, outH: number, p: ProcessParams): ProcessResult {
    // Bound the CPU cost: process at most ~2 MP, the compositor scales it up.
    const k = Math.min(1, Math.sqrt(2_100_000 / Math.max(1, outW * outH)))
    const w = Math.max(1, Math.round(outW * k))
    const h = Math.max(1, Math.round(outH * k))
    if (this.canvas.width < w || this.canvas.height < h) {
      this.canvas.width = Math.max(this.canvas.width, w)
      this.canvas.height = Math.max(this.canvas.height, h)
    }
    const c = this.ctx
    c.clearRect(0, 0, w, h)
    const { crop } = p
    c.imageSmoothingEnabled = true
    c.drawImage(
      source,
      crop.left * srcW,
      crop.top * srcH,
      Math.max(1, srcW * (1 - crop.left - crop.right)),
      Math.max(1, srcH * (1 - crop.top - crop.bottom)),
      0,
      0,
      w,
      h
    )
    const img = c.getImageData(0, 0, w, h)
    const d = img.data
    const src = p.adjustments.sharpen > 0 ? new Uint8ClampedArray(d) : d
    const a = p.adjustments
    const ck = p.chromaKey
    const [kr, kg, kb] = hexToRgb(ck.color)
    const kcb = cb(kr, kg, kb)
    const kcr = cr(kr, kg, kb)
    const m = p.mask
    const plan = maskPlan(m, p.masks, w, h)
    const shape = plan.shape
    const rasterCov = shape === 5 ? plan.cov : null
    const lk = p.lumaKey?.enabled ? p.lumaKey : null
    const expand = (m.expansion ?? 0) * Math.min(w, h)
    const rot = (-m.rotation * Math.PI) / 180
    const cs = Math.cos(rot)
    const sn = Math.sin(rot)
    const hx = Math.max(m.width * w * 0.5, 0.5)
    const hy = Math.max(m.height * h * 0.5, 0.5)
    const feather = m.feather * Math.min(w, h)
    const radius = Math.min(p.radiusPx * k, Math.min(w, h) * 0.5)
    const expo = Math.pow(2, a.exposure * 2)
    const adj = adjustValues(a)
    const cpx = [0, 0, 0]
    const grade = p.grade ?? null
    const gpx = [0, 0, 0]
    // With a look the mask applies AFTER it (see LayerProcessor.process).
    const maskAfter = !chainIsEmpty(p.look) && shape > 0 ? new Float32Array(w * h) : null
    // Filter before Adjust (CO-025): LUTs run here, before the adjustments.
    const preLuts = baseLuts(p.look).slice(0, 2)
    const lo = new Float32Array(3)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        let r = src[i] / 255
        let g = src[i + 1] / 255
        let b = src[i + 2] / 255
        let al = src[i + 3] / 255
        if (a.sharpen > 0) {
          const n = (dx: number, dy: number, ch: number) => {
            const xx = Math.min(w - 1, Math.max(0, x + dx))
            const yy = Math.min(h - 1, Math.max(0, y + dy))
            return src[(yy * w + xx) * 4 + ch] / 255
          }
          const s = a.sharpen * 1.5
          r = clamp01(r + s * (4 * r - n(1, 0, 0) - n(-1, 0, 0) - n(0, 1, 0) - n(0, -1, 0)))
          g = clamp01(g + s * (4 * g - n(1, 0, 1) - n(-1, 0, 1) - n(0, 1, 1) - n(0, -1, 1)))
          b = clamp01(b + s * (4 * b - n(1, 0, 2) - n(-1, 0, 2) - n(0, 1, 2) - n(0, -1, 2)))
        }
        if (ck.enabled) {
          const dist = Math.hypot(cb(r, g, b) - kcb, cr(r, g, b) - kcr)
          const base = dist - ck.similarity * 0.5
          const mm = Math.pow(clamp01(base / Math.max(ck.smoothness * 0.3, 0.001)), 1.5)
          if (ck.spill > 0) {
            const spill = Math.pow(clamp01(base / Math.max(ck.spill * 0.5, 0.001)), 1.5)
            const l = luma(r, g, b)
            r = l + (r - l) * spill
            g = l + (g - l) * spill
            b = l + (b - l) * spill
          }
          al *= mm
        }
        if (lk) {
          let ly = luma(r, g, b)
          if (lk.invert) ly = 1 - ly
          al *= clamp01((ly - lk.threshold) / Math.max(lk.softness, 0.001))
        }
        for (const { lut, mix } of preLuts) {
          sampleLut(lut, r, g, b, lo)
          r += (lo[0] - r) * mix
          g += (lo[1] - g) * mix
          b += (lo[2] - b) * mix
        }
        cpx[0] = r
        cpx[1] = g
        cpx[2] = b
        adjustPixel(adj, cpx, expo)
        r = cpx[0]
        g = cpx[1]
        b = cpx[2]
        if (grade) {
          gpx[0] = clamp01(r)
          gpx[1] = clamp01(g)
          gpx[2] = clamp01(b)
          applyGradePixel(grade, gpx)
          r = gpx[0]
          g = gpx[1]
          b = gpx[2]
        }
        const u = (x + 0.5) / w
        const v = (y + 0.5) / h
        if (a.vignette > 0) {
          const rr = Math.hypot(u - 0.5, v - 0.5) * Math.SQRT2
          const f = 1 - a.vignette * smoothstep(0.35, 1, rr)
          r *= f
          g *= f
          b *= f
        }
        const px = u * w
        const py = v * h
        if (rasterCov) {
          let cov = rasterCov[y * w + x] / 255
          if (plan.invert) cov = 1 - cov
          if (maskAfter) maskAfter[y * w + x] = cov
          else al *= cov
        } else if (shape > 0) {
          const qx0 = px - m.centerX * w
          const qy0 = py - m.centerY * h
          const qx = qx0 * cs - qy0 * sn
          const qy = qx0 * sn + qy0 * cs
          let sd: number
          if (shape === 1) sd = sdRoundBox(qx, qy, hx, hy, m.roundness * Math.min(hx, hy))
          else if (shape === 2) sd = (Math.hypot(qx / hx, qy / hy) - 1) * Math.min(hx, hy)
          else if (shape === 3) sd = qy
          else sd = Math.abs(qy) - hy
          let cov = coverage(sd - expand, feather)
          if (plan.invert) cov = 1 - cov
          if (maskAfter) maskAfter[y * w + x] = cov
          else al *= cov
        }
        if (radius > 0) al *= coverage(sdRoundBox(px - w * 0.5, py - h * 0.5, w * 0.5, h * 0.5, radius), 1)
        d[i] = clamp01(r) * 255
        d[i + 1] = clamp01(g) * 255
        d[i + 2] = clamp01(b) * 255
        d[i + 3] = al * 255
      }
    }
    if (!chainIsEmpty(p.look)) applyLookCpu(d, w, h, p.look!)
    if (maskAfter) for (let j = 0; j < maskAfter.length; j++) d[j * 4 + 3] = d[j * 4 + 3] * maskAfter[j]
    c.putImageData(img, 0, 0)
    return { canvas: this.canvas, sx: 0, sy: 0, sw: w, sh: h }
  }
}
