/**
 * Gain limits and the master output safety stage.
 *
 * Clip volume can go up to 50x (+34 dB) so very quiet recordings can be made
 * audible. Boosting that far can push the mix past full scale, so the mix
 * graph ends in a soft clipper: it is exactly transparent below
 * SOFT_CLIP_THRESHOLD and bends smoothly (tanh knee, continuous slope) toward
 * SOFT_CLIP_CEILING above it, instead of the harsh square-off of hard digital
 * clipping. It is a per-sample curve (Web Audio WaveShaperNode), so it adds no
 * latency and behaves identically in live preview and the offline export mix.
 */

/** Largest per-clip volume (linear gain). 50x ≈ +34 dB. */
export const MAX_CLIP_GAIN = 50
/** Largest per-clip volume in dB (≈ 33.98). */
export const MAX_CLIP_DB = 20 * Math.log10(MAX_CLIP_GAIN)

/** Below this level (≈ -1 dBFS) the output is untouched. */
export const SOFT_CLIP_THRESHOLD = 0.891
/** The output never exceeds this level (≈ -0.1 dBFS). */
export const SOFT_CLIP_CEILING = 0.989
/**
 * Input span the shaper curve covers (±SOFT_CLIP_RANGE, ≈ +18 dBFS). The
 * WaveShaper clamps inputs outside [-1, 1] to the curve's end points, so the
 * graph scales the signal down by this before the shaper and the curve scales
 * it back up; anything louder than this sits at the ceiling.
 */
export const SOFT_CLIP_RANGE = 8

/** Soft clip transfer function for one sample. */
export function softClip(x: number): number {
  const a = Math.abs(x)
  if (a <= SOFT_CLIP_THRESHOLD) return x
  const room = SOFT_CLIP_CEILING - SOFT_CLIP_THRESHOLD
  const y = SOFT_CLIP_THRESHOLD + room * Math.tanh((a - SOFT_CLIP_THRESHOLD) / room)
  return x < 0 ? -y : y
}

/**
 * WaveShaper curve for an input pre-scaled by 1/SOFT_CLIP_RANGE: sample i maps
 * u = -1 + 2i/(n-1) to softClip(u·RANGE). Inside the threshold every point
 * lies on the line y = u·RANGE, so the shaper's linear interpolation between
 * points is exact there and quiet material passes through unchanged.
 */
export function softClipCurve(n = 65537): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const u = -1 + (2 * i) / (n - 1)
    curve[i] = softClip(u * SOFT_CLIP_RANGE)
  }
  return curve
}
