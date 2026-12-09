/**
 * Auto reframe: keep the subject in view when a wide video is placed on a
 * narrower canvas (e.g. 16:9 footage in a 9:16 project), CapCut-style.
 *
 * The AI worker samples the clip and reports where the subject is in each
 * sample (a person from the optional cutout model, or the centre of motion
 * when that model isn't installed). This module turns those samples into a
 * smooth "virtual camera" path and writes it as `visual.transform.x/y`
 * keyframes with the clip set to Fill, so preview and export (which both read
 * keyframes through the resolver) follow it exactly.
 */
import { createId } from '../model/ids'
import { secondsToUs, type Micros } from '../model/time'
import type { Keyframe, Project, VideoClip } from '../model/types'

export interface SubjectSample {
  /** Source time in seconds. */
  t: number
  /** Subject centre as a fraction of the source frame (0 = left/top, 1 = right/bottom). */
  x: number
  y: number
  /** Confidence 0..1 (0 = nothing found; the camera holds). */
  weight: number
}

export interface ReframeOptions {
  /** 0..1, how calmly the camera follows (default 0.6). Higher = smoother, slower. */
  smoothing?: number
  /** Keyframe simplification tolerance, in canvas fractions (default 0.004). */
  tolerance?: number
}

/**
 * Size of the layer box relative to the canvas for a clip shown with Fill:
 * lw/lh are the box width/height as fractions of the canvas width/height.
 */
export function fillLayerSize(srcW: number, srcH: number, canvasW: number, canvasH: number, scale = 1): { lw: number; lh: number } {
  const s = Math.max(canvasW / srcW, canvasH / srcH) * scale
  return { lw: (srcW * s) / canvasW, lh: (srcH * s) / canvasH }
}

/**
 * Layer centre (canvas fraction) that puts source position `s` (fraction of
 * the source) at the canvas centre, clamped so the layer still covers the
 * canvas. `l` is the layer size as a fraction of the canvas on that axis.
 */
export function centerFor(s: number, l: number): number {
  const want = 0.5 - (s - 0.5) * l
  if (l <= 1) return 0.5
  const lo = 1 - l / 2
  const hi = l / 2
  return Math.min(hi, Math.max(lo, want))
}

/** Fill gaps (weight 0) with the nearest confident sample, then smooth forward and backward (no lag). */
export function smoothPath(samples: readonly SubjectSample[], smoothing = 0.6): { t: number; x: number; y: number }[] {
  const pts = [...samples].sort((a, b) => a.t - b.t)
  if (!pts.length) return []
  const conf = pts.map((p) => p.weight > 0.05)
  if (!conf.some(Boolean)) return pts.map((p) => ({ t: p.t, x: 0.5, y: 0.5 }))
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  // Hold the last confident position through gaps (and the first one before it appears).
  let last = conf.indexOf(true)
  for (let i = 0; i < pts.length; i++) {
    if (conf[i]) last = i
    else {
      xs[i] = xs[last]
      ys[i] = ys[last]
    }
  }
  // Zero-phase exponential smoothing, time-aware so sample spacing doesn't matter.
  const tau = 0.15 + smoothing * 1.2 // seconds
  const pass = (arr: number[], order: number[]) => {
    let prev = arr[order[0]]
    let prevT = pts[order[0]].t
    for (const i of order) {
      const a = 1 - Math.exp(-Math.abs(pts[i].t - prevT) / tau)
      prev = prev + (arr[i] - prev) * a
      arr[i] = prev
      prevT = pts[i].t
    }
  }
  const fwd = pts.map((_, i) => i)
  const back = [...fwd].reverse()
  pass(xs, fwd)
  pass(xs, back)
  pass(ys, fwd)
  pass(ys, back)
  return pts.map((p, i) => ({ t: p.t, x: xs[i], y: ys[i] }))
}

/** Ramer–Douglas–Peucker on (time, value), keeping first and last points. */
export function simplify(points: readonly { t: number; v: number }[], tolerance: number): { t: number; v: number }[] {
  if (points.length <= 2) return [...points]
  const keep = new Array(points.length).fill(false)
  keep[0] = keep[points.length - 1] = true
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const pa = points[a]
    const pb = points[b]
    let maxD = -1
    let idx = -1
    for (let i = a + 1; i < b; i++) {
      const p = points[i]
      const f = pb.t === pa.t ? 0 : (p.t - pa.t) / (pb.t - pa.t)
      const d = Math.abs(p.v - (pa.v + (pb.v - pa.v) * f))
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > tolerance && idx > 0) {
      keep[idx] = true
      stack.push([a, idx], [idx, b])
    }
  }
  return points.filter((_, i) => keep[i])
}

export interface ReframePlan {
  /** Keyframes (clip-local µs) for visual.transform.x / .y; empty when that axis has no room to move. */
  x: Keyframe[]
  y: Keyframe[]
}

/**
 * Build the camera path for one clip. `samples` are in SOURCE seconds;
 * `srcW/srcH` are the displayed source size (after rotation).
 */
export function planReframe(
  clip: Pick<VideoClip, 'start' | 'duration' | 'sourceIn' | 'speed' | 'reverse'>,
  samples: readonly SubjectSample[],
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  opts: ReframeOptions = {}
): ReframePlan {
  const { lw, lh } = fillLayerSize(srcW, srcH, canvasW, canvasH)
  const path = smoothPath(samples, opts.smoothing ?? 0.6)
  return pathToPlan(clip, path, lw, lh, opts.tolerance ?? 0.004)
}

/**
 * Turn a camera path (source seconds → where the camera looks, as source
 * fractions) into simplified x/y keyframes for a layer of size lw×lh
 * (fractions of the canvas). Axes with no room to move get no keyframes.
 */
export function pathToPlan(
  clip: Pick<VideoClip, 'start' | 'duration' | 'sourceIn' | 'speed' | 'reverse'>,
  path: readonly { t: number; x: number; y: number }[],
  lw: number,
  lh: number,
  tol: number
): ReframePlan {
  const speed = clip.speed > 0 ? clip.speed : 1
  const srcStart = clip.sourceIn / 1e6
  const toLocal = (t: number): Micros => {
    const local = Math.round(secondsToUs(t - srcStart) / speed)
    return clip.reverse ? clip.duration - local : local
  }
  const axis = (l: number, pick: (p: { x: number; y: number }) => number): Keyframe[] => {
    if (l <= 1.0001 || !path.length) return []
    const pts = path
      .map((p) => ({ t: toLocal(p.t), v: centerFor(pick(p), l) }))
      .filter((p) => p.t >= 0 && p.t <= clip.duration)
      .sort((a, b) => a.t - b.t)
    if (!pts.length) return []
    // Clamp the ends to the clip so the path covers it fully.
    if (pts[0].t > 0) pts.unshift({ t: 0, v: pts[0].v })
    if (pts[pts.length - 1].t < clip.duration - 1) pts.push({ t: clip.duration - 1, v: pts[pts.length - 1].v })
    const simple = simplify(pts, tol)
    return simple.map((p) => ({ id: createId('kf'), time: p.t, value: round4(p.v), easing: 'linear' as const }))
  }
  return { x: axis(lw, (p) => p.x), y: axis(lh, (p) => p.y) }
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000
}

/** Apply a plan to a clip in a draft project: Fill, scale 1, and the camera keyframes. */
export function applyReframe(p: Project, clipId: string, plan: ReframePlan): void {
  const clip = p.clips[clipId]
  if (!clip || (clip.type !== 'video' && clip.type !== 'image')) throw new Error('Select a video clip to reframe')
  clip.visual.fit = 'fill'
  clip.visual.transform.scaleX = 1
  clip.visual.transform.scaleY = 1
  clip.visual.transform.rotation = 0
  for (const [axis, keys] of [['x', plan.x], ['y', plan.y]] as const) {
    const path = `visual.transform.${axis}`
    if (keys.length) {
      clip.keyframes[path] = keys
      clip.visual.transform[axis] = keys[0].value
    } else {
      delete clip.keyframes[path]
      clip.visual.transform[axis] = 0.5
    }
  }
}
