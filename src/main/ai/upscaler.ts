/**
 * Real-ESRGAN "compact" upscaler (SRVGGNetCompact, BSD-3-Clause, xinntao).
 *
 * The app downloads the official PyTorch weights from the Real-ESRGAN GitHub
 * release and builds the ONNX graph itself (torchWeights.ts + onnxWriter.ts),
 * so no third-party conversion is involved. Network: conv 3→F, PReLU, N × (conv
 * F→F, PReLU), conv F→3·s², pixel shuffle (DepthToSpace CRD) + the input
 * upsampled ×s nearest. Input/output RGB 0..1, NCHW.
 *
 * Frames are processed in overlapping tiles (bounded memory on 4K frames);
 * each tile's border is thrown away, so the stitched result matches a
 * whole-frame pass except for float rounding.
 */
import { writeOnnx, type OnnxInitializer, type OnnxNode } from './onnxWriter'
import type { TorchTensor } from './torchWeights'

export interface CompactNet {
  onnx: Uint8Array
  scale: number
}

/** ONNX graph of an SRVGGNetCompact state dict (`body.<i>.weight|bias`). */
export function compactNetOnnx(weights: Map<string, TorchTensor>): CompactNet {
  const layers: number[] = []
  for (const k of weights.keys()) {
    const m = /^body\.(\d+)\.weight$/.exec(k)
    if (m) layers.push(Number(m[1]))
  }
  layers.sort((a, b) => a - b)
  if (!layers.length || layers[0] !== 0) throw new Error('These weights are not a Real-ESRGAN compact model')
  const nodes: OnnxNode[] = []
  const inits: OnnxInitializer[] = []
  let cur = 'input'
  let lastOut = 0
  layers.forEach((i, n) => {
    const w = weights.get(`body.${i}.weight`)!
    const out = `t${i}`
    if (w.shape.length === 4) {
      const b = weights.get(`body.${i}.bias`)
      if (!b) throw new Error(`body.${i}.bias is missing`)
      inits.push({ name: `w${i}`, dims: w.shape, data: w.data }, { name: `b${i}`, dims: b.shape, data: b.data })
      nodes.push({ op: 'Conv', inputs: [cur, `w${i}`, `b${i}`], outputs: [out], attrs: { kernel_shape: [w.shape[2], w.shape[3]], pads: [1, 1, 1, 1], strides: [1, 1] } })
      lastOut = w.shape[0]
    } else if (w.shape.length === 1) {
      // PReLU slope per channel, broadcast over H and W.
      inits.push({ name: `w${i}`, dims: [w.shape[0], 1, 1], data: w.data })
      nodes.push({ op: 'PRelu', inputs: [cur, `w${i}`], outputs: [out] })
    } else throw new Error(`Unexpected layer shape at body.${i}`)
    if (n > 0 && layers[n - 1] !== i - 1) throw new Error('Real-ESRGAN layers are not consecutive')
    cur = out
  })
  const scale = Math.round(Math.sqrt(lastOut / 3))
  if (scale * scale * 3 !== lastOut || scale < 1 || scale > 8) throw new Error('Unexpected Real-ESRGAN output layer')
  inits.push({ name: 'roi', dims: [0], data: new Float32Array(0) }, { name: 'scales', dims: [4], data: Float32Array.from([1, 1, scale, scale]) })
  nodes.push(
    { op: 'DepthToSpace', inputs: [cur], outputs: ['shuffled'], attrs: { blocksize: scale, mode: 'CRD' } },
    { op: 'Resize', inputs: ['input', 'roi', 'scales'], outputs: ['base'], attrs: { mode: 'nearest', nearest_mode: 'floor', coordinate_transformation_mode: 'asymmetric' } },
    { op: 'Add', inputs: ['shuffled', 'base'], outputs: ['output'] }
  )
  return {
    scale,
    onnx: writeOnnx({
      name: 'srvgg_compact',
      nodes,
      initializers: inits,
      inputs: [{ name: 'input', dims: [1, 3, 'height', 'width'] }],
      outputs: [{ name: 'output', dims: [1, 3, 'out_height', 'out_width'] }]
    })
  }
}

/** Runs the network on one planar RGB tile (0..1); returns planar RGB of (w·s) × (h·s). */
export type TileRunner = (chw: Float32Array, w: number, h: number) => Promise<Float32Array>

export interface UpscaleOptions {
  /** Network scale factor. */
  scale: number
  /** Tile size in input pixels (without the overlap). */
  tile?: number
  /** Context pixels added on each side of a tile and discarded after. */
  pad?: number
  signal?: AbortSignal
  onTile?: (done: number, total: number) => void
}

/**
 * Upscale an RGBA frame by the network's factor. Colour goes through the
 * network tile by tile; alpha (if any pixel isn't opaque) is upscaled
 * bilinearly so cutouts keep their transparency.
 */
export async function upscaleRgba(rgba: Uint8Array, width: number, height: number, run: TileRunner, opts: UpscaleOptions): Promise<{ rgba: Uint8Array; width: number; height: number }> {
  const s = opts.scale
  const tile = Math.max(16, opts.tile ?? 192)
  const pad = Math.max(0, opts.pad ?? 16)
  const W = width * s
  const H = height * s
  const out = new Uint8Array(W * H * 4)
  const tilesX = Math.ceil(width / tile)
  const tilesY = Math.ceil(height / tile)
  let done = 0
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      if (opts.signal?.aborted) throw new Error('Cancelled')
      const x0 = tx * tile
      const y0 = ty * tile
      const x1 = Math.min(width, x0 + tile)
      const y1 = Math.min(height, y0 + tile)
      const px0 = Math.max(0, x0 - pad)
      const py0 = Math.max(0, y0 - pad)
      const px1 = Math.min(width, x1 + pad)
      const py1 = Math.min(height, y1 + pad)
      const tw = px1 - px0
      const th = py1 - py0
      const chw = new Float32Array(3 * tw * th)
      for (let y = 0; y < th; y++)
        for (let x = 0; x < tw; x++) {
          const si = ((py0 + y) * width + px0 + x) * 4
          const di = y * tw + x
          chw[di] = rgba[si] / 255
          chw[tw * th + di] = rgba[si + 1] / 255
          chw[2 * tw * th + di] = rgba[si + 2] / 255
        }
      const res = await run(chw, tw, th)
      const ow = tw * s
      const oh = th * s
      if (res.length < 3 * ow * oh) throw new Error('The upscaler returned a frame of the wrong size')
      // Keep only the tile's own area of the result.
      for (let y = (y0 - py0) * s; y < (y1 - py0) * s; y++) {
        const oy = py0 * s + y
        for (let x = (x0 - px0) * s; x < (x1 - px0) * s; x++) {
          const ox = px0 * s + x
          const si = y * ow + x
          const di = (oy * W + ox) * 4
          out[di] = clamp255(res[si])
          out[di + 1] = clamp255(res[ow * oh + si])
          out[di + 2] = clamp255(res[2 * ow * oh + si])
        }
      }
      opts.onTile?.(++done, tilesX * tilesY)
    }
  }
  upscaleAlpha(rgba, width, height, out, W, H)
  return { rgba: out, width: W, height: H }
}

function clamp255(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255)
}

/** Bilinear alpha into `out` (opaque fast path). */
function upscaleAlpha(src: Uint8Array, w: number, h: number, out: Uint8Array, W: number, H: number): void {
  let opaque = true
  for (let i = 3; i < src.length; i += 4)
    if (src[i] !== 255) {
      opaque = false
      break
    }
  if (opaque) {
    for (let i = 3; i < out.length; i += 4) out[i] = 255
    return
  }
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, Math.max(0, ((y + 0.5) * h) / H - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(h - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, ((x + 0.5) * w) / W - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(w - 1, x0 + 1)
      const wx = fx - x0
      const a = src[(y0 * w + x0) * 4 + 3] * (1 - wx) + src[(y0 * w + x1) * 4 + 3] * wx
      const b = src[(y1 * w + x0) * 4 + 3] * (1 - wx) + src[(y1 * w + x1) * 4 + 3] * wx
      out[(y * W + x) * 4 + 3] = Math.round(a * (1 - wy) + b * wy)
    }
  }
}

/**
 * Downscale RGBA by an area average to exactly (W, H) (used to turn the
 * network's ×4 into ×2 or to fit a size cap; area averaging keeps the detail
 * the network added without aliasing).
 */
export function areaResize(src: Uint8Array, w: number, h: number, W: number, H: number): Uint8Array {
  if (W === w && H === h) return src
  const out = new Uint8Array(W * H * 4)
  const sx = w / W
  const sy = h / H
  for (let y = 0; y < H; y++) {
    const fy0 = y * sy
    const fy1 = fy0 + sy
    for (let x = 0; x < W; x++) {
      const fx0 = x * sx
      const fx1 = fx0 + sx
      const acc = [0, 0, 0, 0]
      let wsum = 0
      for (let yy = Math.floor(fy0); yy < Math.min(h, Math.ceil(fy1)); yy++) {
        const wy = Math.min(fy1, yy + 1) - Math.max(fy0, yy)
        for (let xx = Math.floor(fx0); xx < Math.min(w, Math.ceil(fx1)); xx++) {
          const wgt = wy * (Math.min(fx1, xx + 1) - Math.max(fx0, xx))
          const i = (yy * w + xx) * 4
          acc[0] += src[i] * wgt
          acc[1] += src[i + 1] * wgt
          acc[2] += src[i + 2] * wgt
          acc[3] += src[i + 3] * wgt
          wsum += wgt
        }
      }
      const o = (y * W + x) * 4
      for (let c = 0; c < 4; c++) out[o + c] = Math.round(acc[c] / (wsum || 1))
    }
  }
  return out
}

/** Largest long side an upscaled video may have (4K UHD) and an upscaled photo (bounded memory). */
export const UPSCALE_MAX_VIDEO = 3840
export const UPSCALE_MAX_PHOTO = 6144

/**
 * Output size for upscaling (w, h) by `factor` within `maxLong` on the long
 * side, keeping the aspect ratio and even dimensions (H.264 4:2:0).
 * Returns null when the picture is already at or above the cap.
 */
export function upscaleTarget(w: number, h: number, factor: number, maxLong: number, even = true): { width: number; height: number } | null {
  const k = Math.min(factor, maxLong / Math.max(w, h))
  if (k <= 1.01) return null
  const r = (v: number) => (even ? Math.max(2, Math.round((v * k) / 2) * 2) : Math.max(1, Math.round(v * k)))
  return { width: r(w), height: r(h) }
}
