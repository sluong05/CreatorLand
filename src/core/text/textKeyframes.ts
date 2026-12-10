/**
 * Keyframed text properties (font size, letter spacing, line spacing, outline
 * width, box opacity, fill and outline colour). The resolver hands the drawer
 * a copy of the clip's TextProps with these evaluated at the frame time, so the
 * preview and the export animate identically.
 */
import { COLOR_KEYFRAME_PATHS, evaluateProperty, packedToHex } from '../model/keyframes'
import type { Micros } from '../model/time'
import type { TextClip, TextProps } from '../model/types'

export const TEXT_NUMBER_KEYFRAME_PATHS = ['text.fontSize', 'text.letterSpacing', 'text.lineHeight', 'text.stroke.width', 'text.background.opacity'] as const
export const TEXT_COLOR_KEYFRAME_PATHS = ['text.color', 'text.stroke.color'] as const

export function hasTextKeyframes(clip: TextClip): boolean {
  for (const path in clip.keyframes) if (path.startsWith('text.') && clip.keyframes[path].length) return true
  return false
}

/** The clip's TextProps at clip-local time `local` (the same object when nothing is keyframed). */
export function textPropsAt(clip: TextClip, local: Micros): TextProps {
  if (!hasTextKeyframes(clip)) return clip.text
  const t: TextProps = { ...clip.text, stroke: { ...clip.text.stroke }, background: { ...clip.text.background } }
  const num = (path: string, min: number, max: number, set: (v: number) => void) => {
    if (!clip.keyframes[path]?.length) return
    const v = evaluateProperty(clip, path, local)
    if (v !== undefined && Number.isFinite(v)) set(Math.max(min, Math.min(max, v)))
  }
  num('text.fontSize', 0.002, 2, (v) => (t.fontSize = v))
  num('text.letterSpacing', -0.5, 2, (v) => (t.letterSpacing = v))
  num('text.lineHeight', 0.5, 4, (v) => (t.lineHeight = v))
  num('text.stroke.width', 0, 1, (v) => (t.stroke.width = v))
  num('text.background.opacity', 0, 1, (v) => (t.background.opacity = v))
  for (const path of TEXT_COLOR_KEYFRAME_PATHS) {
    if (!COLOR_KEYFRAME_PATHS.has(path) || !clip.keyframes[path]?.length) continue
    const v = evaluateProperty(clip, path, local)
    if (v === undefined) continue
    if (path === 'text.color') t.color = packedToHex(v)
    else t.stroke.color = packedToHex(v)
  }
  return t
}
