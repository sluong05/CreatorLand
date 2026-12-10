/**
 * General-object (salient subject) matting with the ISNet / U²-Net ONNX models
 * rembg publishes (Apache-2.0). Pure pre/post-processing here; the session runs
 * on onnxruntime-node in the AI worker (engine.ts).
 *
 * Pre: bilinear resize of the RGB frame to the model's square input, divide by
 * the frame's brightest channel value, then (x − mean) / std per channel (the
 * same as rembg). Post: min–max normalize the first output map and resize it
 * back to the frame size as 0..255 alpha.
 */

export interface ObjectInputSpec {
  size: number
  mean: readonly [number, number, number]
  std: readonly [number, number, number]
}

/** RGBA frame → planar float32 NCHW input of `spec.size`². */
export function objectInput(rgba: Uint8Array, width: number, height: number, spec: ObjectInputSpec): Float32Array {
  const S = spec.size
  const out = new Float32Array(3 * S * S)
  let max = 1
  for (let i = 0; i < width * height * 4; i += 4) max = Math.max(max, rgba[i], rgba[i + 1], rgba[i + 2])
  const sx = width / S
  const sy = height / S
  for (let y = 0; y < S; y++) {
    const fy = Math.min(height - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(height - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < S; x++) {
      const fx = Math.min(width - 1, Math.max(0, (x + 0.5) * sx - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(width - 1, x0 + 1)
      const wx = fx - x0
      const a = (y0 * width + x0) * 4
      const b = (y0 * width + x1) * 4
      const c = (y1 * width + x0) * 4
      const d = (y1 * width + x1) * 4
      for (let ch = 0; ch < 3; ch++) {
        const v = (rgba[a + ch] * (1 - wx) + rgba[b + ch] * wx) * (1 - wy) + (rgba[c + ch] * (1 - wx) + rgba[d + ch] * wx) * wy
        out[ch * S * S + y * S + x] = (v / max - spec.mean[ch]) / spec.std[ch]
      }
    }
  }
  return out
}

/** Model output map (size², any range) → alpha (0..255) at width × height. */
export function objectAlpha(pred: Float32Array | number[], size: number, width: number, height: number): Uint8Array {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < size * size; i++) {
    const v = pred[i]
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const range = hi - lo > 1e-6 ? hi - lo : 1
  const out = new Uint8Array(width * height)
  const sx = size / width
  const sy = size / height
  for (let y = 0; y < height; y++) {
    const fy = Math.min(size - 1, Math.max(0, (y + 0.5) * sy - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(size - 1, y0 + 1)
    const wy = fy - y0
    for (let x = 0; x < width; x++) {
      const fx = Math.min(size - 1, Math.max(0, (x + 0.5) * sx - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(size - 1, x0 + 1)
      const wx = fx - x0
      const v = (pred[y0 * size + x0] * (1 - wx) + pred[y0 * size + x1] * wx) * (1 - wy) + (pred[y1 * size + x0] * (1 - wx) + pred[y1 * size + x1] * wx) * wy
      out[y * width + x] = Math.round(Math.min(1, Math.max(0, (v - lo) / range)) * 255)
    }
  }
  return out
}
