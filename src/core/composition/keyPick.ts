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
