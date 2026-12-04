/**
 * Keyframe animation presets for photos and videos (fade, slide, zoom, pan,
 * Ken Burns). Unlike the in/out/loop presets on `visual.animationIn/Out/Loop`
 * (evaluated procedurally by the resolver and re-fitted when a clip is
 * trimmed), these WRITE ordinary keyframes, so the result shows up on the
 * timeline and can be edited key by key afterwards.
 *
 * Values are relative to the property's current value at the start of the
 * window (so a zoom on a picture-in-picture layer zooms from its own size).
 * Applying a preset replaces only that property's keys inside the window.
 */
import { evaluateProperty, replaceKeyframeRange } from '../model/keyframes'
import { getTrack } from '../model/queries'
import { US_PER_SECOND, type Micros } from '../model/time'
import type { Easing, Id, Project, VisualClip } from '../model/types'
import { TimelineError } from '../timeline/operations'

export type KeyframePresetId =
  | 'fade-in'
  | 'fade-out'
  | 'slide-in-left'
  | 'slide-in-right'
  | 'slide-in-up'
  | 'slide-in-down'
  | 'slide-out-left'
  | 'slide-out-right'
  | 'zoom-in'
  | 'zoom-out'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'pan-down'
  | 'ken-burns-in'
  | 'ken-burns-out'
  | 'ken-burns-left'
  | 'ken-burns-right'

/** Where a preset sits in the clip: the first/last `duration` µs, or the whole clip. */
type Span = 'in' | 'out' | 'whole'

interface Channel {
  /** One property, or 'scale' for scaleX+scaleY together. */
  prop: 'visual.opacity' | 'visual.transform.x' | 'visual.transform.y' | 'scale'
  /** Value at start / end of the window, from the base value. */
  from(base: number): number
  to(base: number): number
}

interface PresetDef {
  id: KeyframePresetId
  label: string
  category: 'In' | 'Out' | 'Zoom & pan' | 'Ken Burns'
  span: Span
  easing: Easing
  channels: Channel[]
}

const same = (b: number) => b
const zoom = (k: number) => (b: number) => b * k
const off = (d: number) => (b: number) => b + d

export const KEYFRAME_PRESETS: PresetDef[] = [
  { id: 'fade-in', label: 'Fade in', category: 'In', span: 'in', easing: 'ease-out', channels: [{ prop: 'visual.opacity', from: () => 0, to: same }] },
  { id: 'slide-in-left', label: 'Slide in from left', category: 'In', span: 'in', easing: 'ease-out', channels: [{ prop: 'visual.transform.x', from: off(-1), to: same }] },
  { id: 'slide-in-right', label: 'Slide in from right', category: 'In', span: 'in', easing: 'ease-out', channels: [{ prop: 'visual.transform.x', from: off(1), to: same }] },
  { id: 'slide-in-up', label: 'Slide in from bottom', category: 'In', span: 'in', easing: 'ease-out', channels: [{ prop: 'visual.transform.y', from: off(1), to: same }] },
  { id: 'slide-in-down', label: 'Slide in from top', category: 'In', span: 'in', easing: 'ease-out', channels: [{ prop: 'visual.transform.y', from: off(-1), to: same }] },
  { id: 'fade-out', label: 'Fade out', category: 'Out', span: 'out', easing: 'ease-in', channels: [{ prop: 'visual.opacity', from: same, to: () => 0 }] },
  { id: 'slide-out-left', label: 'Slide out to left', category: 'Out', span: 'out', easing: 'ease-in', channels: [{ prop: 'visual.transform.x', from: same, to: off(-1) }] },
  { id: 'slide-out-right', label: 'Slide out to right', category: 'Out', span: 'out', easing: 'ease-in', channels: [{ prop: 'visual.transform.x', from: same, to: off(1) }] },
  { id: 'zoom-in', label: 'Zoom in', category: 'Zoom & pan', span: 'whole', easing: 'ease-in-out', channels: [{ prop: 'scale', from: same, to: zoom(1.3) }] },
  { id: 'zoom-out', label: 'Zoom out', category: 'Zoom & pan', span: 'whole', easing: 'ease-in-out', channels: [{ prop: 'scale', from: zoom(1.3), to: same }] },
  // Pans need the layer larger than the frame so no edge shows: 115% scale, ±7% move stays covered.
  { id: 'pan-left', label: 'Pan left', category: 'Zoom & pan', span: 'whole', easing: 'linear', channels: [{ prop: 'scale', from: zoom(1.15), to: zoom(1.15) }, { prop: 'visual.transform.x', from: off(0.07), to: off(-0.07) }] },
  { id: 'pan-right', label: 'Pan right', category: 'Zoom & pan', span: 'whole', easing: 'linear', channels: [{ prop: 'scale', from: zoom(1.15), to: zoom(1.15) }, { prop: 'visual.transform.x', from: off(-0.07), to: off(0.07) }] },
  { id: 'pan-up', label: 'Pan up', category: 'Zoom & pan', span: 'whole', easing: 'linear', channels: [{ prop: 'scale', from: zoom(1.15), to: zoom(1.15) }, { prop: 'visual.transform.y', from: off(0.07), to: off(-0.07) }] },
  { id: 'pan-down', label: 'Pan down', category: 'Zoom & pan', span: 'whole', easing: 'linear', channels: [{ prop: 'scale', from: zoom(1.15), to: zoom(1.15) }, { prop: 'visual.transform.y', from: off(-0.07), to: off(0.07) }] },
  { id: 'ken-burns-in', label: 'Ken Burns: push in', category: 'Ken Burns', span: 'whole', easing: 'ease-in-out', channels: [{ prop: 'scale', from: zoom(1.05), to: zoom(1.3) }, { prop: 'visual.transform.x', from: same, to: off(-0.03) }, { prop: 'visual.transform.y', from: same, to: off(-0.02) }] },
  { id: 'ken-burns-out', label: 'Ken Burns: pull out', category: 'Ken Burns', span: 'whole', easing: 'ease-in-out', channels: [{ prop: 'scale', from: zoom(1.3), to: zoom(1.05) }, { prop: 'visual.transform.x', from: off(0.03), to: same }, { prop: 'visual.transform.y', from: off(0.02), to: same }] },
  { id: 'ken-burns-left', label: 'Ken Burns: drift left', category: 'Ken Burns', span: 'whole', easing: 'ease-in-out', channels: [{ prop: 'scale', from: zoom(1.15), to: zoom(1.25) }, { prop: 'visual.transform.x', from: off(0.05), to: off(-0.05) }] },
  { id: 'ken-burns-right', label: 'Ken Burns: drift right', category: 'Ken Burns', span: 'whole', easing: 'ease-in-out', channels: [{ prop: 'scale', from: zoom(1.15), to: zoom(1.25) }, { prop: 'visual.transform.x', from: off(-0.05), to: off(0.05) }] }
]

export const DEFAULT_PRESET_DURATION: Micros = Math.round(0.6 * US_PER_SECOND)

/**
 * Write a preset's keyframes onto a visual clip. `duration` sets the length of
 * in/out presets (capped at the clip length); whole-clip presets span the clip.
 * Returns the clip-local [from, to] window that was written.
 */
export function applyKeyframePreset(p: Project, clipId: Id, presetId: KeyframePresetId, opts: { duration?: Micros } = {}): { from: Micros; to: Micros } {
  const c = p.clips[clipId]
  if (!c) throw new TimelineError('Clip not found')
  if (c.type === 'audio') throw new TimelineError('Animation presets apply to visual clips')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  const def = KEYFRAME_PRESETS.find((d) => d.id === presetId)
  if (!def) throw new TimelineError(`Unknown preset ${presetId}`)
  const clip = c as VisualClip
  const len = Math.max(1, Math.min(clip.duration, Math.round(opts.duration ?? DEFAULT_PRESET_DURATION)))
  const from = def.span === 'out' ? clip.duration - len : 0
  const to = def.span === 'in' ? len : clip.duration
  // The value the layer rests at: for "in", where it ends; for "out"/"whole", where it starts.
  const restAt = def.span === 'in' ? to : from
  for (const ch of def.channels) {
    const paths = ch.prop === 'scale' ? ['visual.transform.scaleX', 'visual.transform.scaleY'] : [ch.prop]
    for (const path of paths) {
      const base = evaluateProperty(clip, path, restAt) ?? 0
      replaceKeyframeRange(clip.keyframes, path, from, to, [
        { time: from, value: ch.from(base) },
        { time: to, value: ch.to(base) }
      ], def.easing)
      // The last key of the window holds; keep the easing of a following segment linear.
      const keys = clip.keyframes[path]
      const last = keys.find((k) => k.time === to)
      if (last && keys[keys.length - 1] !== last) last.easing = 'linear'
    }
  }
  return { from, to }
}
