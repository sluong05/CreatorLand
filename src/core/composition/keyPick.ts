/**
 * Chroma-key eyedropper (MK-006): pick the key colour from the clip's own
 * pixels at a point of the preview. The picked colour must be what the key
 * compares against, i.e. the source pixel BEFORE the key, colour adjustments,
 * filters, effects, masks or blending. `keySampleProject` builds a throwaway
 * project that renders only that clip that way (same position, crop and
 * animation, so the click lands on the same spot); `averageHex` averages a
 * small square of the rendered pixels around the click.
 */
import { createColorAdjustments } from '../model/factories'
import { createColorGrade } from '../effects/colorGrade'
import type { Id, Project, VisualClip } from '../model/types'

/** Keyframed paths that decide where the picture is (kept); everything else is dropped. */
const GEOMETRY = /^visual\.(transform|crop)\./

export function keySampleProject(project: Project, clipId: Id): Project | null {
  const src = project.clips[clipId]
  if (!src || (src.type !== 'video' && src.type !== 'image')) return null
  const p = structuredClone(project) as Project
  const c = p.clips[clipId] as VisualClip
  p.clips = { [clipId]: c }
  p.transitions = {}
  p.settings = { ...p.settings, background: { type: 'color', color: '#000000' } }
  for (const t of p.tracks) if (t.id === c.trackId) t.hidden = false
  c.enabled = true
  const v = c.visual
  v.chromaKey = { ...v.chromaKey, enabled: false }
  v.adjustments = createColorAdjustments()
  v.color = createColorGrade()
  v.filter = null
  v.effects = []
  v.mask = { ...v.mask, shape: 'none' }
  v.opacity = 1
  v.blendMode = 'normal'
  v.cornerRadius = 0
  v.border = { ...v.border, enabled: false }
  v.shadow = { ...v.shadow, enabled: false }
  v.backgroundColor = null
  v.motionBlur = null
  delete v.canvasBackground
  delete v.matte
  if (c.type === 'video') {
    c.slowMo = undefined
    c.stabilization = null
  }
  c.keyframes = Object.fromEntries(Object.entries(c.keyframes).filter(([k]) => GEOMETRY.test(k)))
  return p
}

/** Average colour of the (2r+1)² pixels around (x, y) of RGBA data, as #rrggbb; null if outside. */
export function averageHex(data: Uint8ClampedArray | Uint8Array, width: number, height: number, x: number, y: number, r = 2): string | null {
  const cx = Math.floor(x)
  const cy = Math.floor(y)
  if (!(cx >= 0 && cy >= 0 && cx < width && cy < height)) return null
  let n = 0
  const sum = [0, 0, 0]
  for (let yy = Math.max(0, cy - r); yy <= Math.min(height - 1, cy + r); yy++)
    for (let xx = Math.max(0, cx - r); xx <= Math.min(width - 1, cx + r); xx++) {
      const i = (yy * width + xx) * 4
      sum[0] += data[i]
      sum[1] += data[i + 1]
      sum[2] += data[i + 2]
      n++
    }
  return '#' + sum.map((s) => Math.round(s / n).toString(16).padStart(2, '0')).join('')
}

/**
 * Auto key colour (MK-007): the dominant saturated hue among the pixels of
 * `rect` (device px, clipped) that lie in its outer `band` fraction (a green
 * screen fills the edges; the subject is usually in the middle). Pixels with
 * saturation < 0.25 or value < 0.15 are ignored. Returns the average colour of
 * the winning 10° hue bin (± one bin), or null when nothing is saturated.
 */
export function dominantKeyColor(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  rect: { x0: number; y0: number; x1: number; y1: number } = { x0: 0, y0: 0, x1: width, y1: height },
  band = 0.2
): string | null {
  const x0 = Math.max(0, Math.floor(rect.x0))
  const y0 = Math.max(0, Math.floor(rect.y0))
  const x1 = Math.min(width, Math.ceil(rect.x1))
  const y1 = Math.min(height, Math.ceil(rect.y1))
  if (x1 <= x0 || y1 <= y0) return null
  const bx = (x1 - x0) * band
  const by = (y1 - y0) * band
  const BINS = 36
  const count = new Float64Array(BINS)
  const sum = Array.from({ length: BINS }, () => [0, 0, 0])
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 200_000)))
  for (let y = y0; y < y1; y += step) {
    const edgeY = y < y0 + by || y >= y1 - by
    for (let x = x0; x < x1; x += step) {
      if (!edgeY && x >= x0 + bx && x < x1 - bx) continue
      const i = (y * width + x) * 4
      if (data[i + 3] < 128) continue
      const r = data[i] / 255
      const g = data[i + 1] / 255
      const b = data[i + 2] / 255
      const mx = Math.max(r, g, b)
      const mn = Math.min(r, g, b)
      if (mx < 0.15 || (mx - mn) / mx < 0.25) continue
      const d = mx - mn
      let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
      h = (h * 60 + 360) % 360
      const k = Math.min(BINS - 1, Math.floor(h / (360 / BINS)))
      count[k]++
      sum[k][0] += data[i]
      sum[k][1] += data[i + 1]
      sum[k][2] += data[i + 2]
    }
  }
  let best = -1
  let bestN = 0
  for (let k = 0; k < BINS; k++) {
    const n = count[(k + BINS - 1) % BINS] + count[k] + count[(k + 1) % BINS]
    if (n > bestN) {
      bestN = n
      best = k
    }
  }
  if (best < 0 || bestN === 0) return null
  const acc = [0, 0, 0]
  let n = 0
  for (const k of [(best + BINS - 1) % BINS, best, (best + 1) % BINS]) {
    n += count[k]
    for (let c = 0; c < 3; c++) acc[c] += sum[k][c]
  }
  return '#' + acc.map((s) => Math.round(s / n).toString(16).padStart(2, '0')).join('')
}
