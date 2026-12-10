/**
 * Motion path (KF-013): the canvas path a clip's keyframed position takes,
 * for drawing on the preview, plus one dot per position keyframe. Dragging a
 * dot rewrites that key's X/Y (`moveMotionKey`), so the path is editable on
 * the canvas. Positions are the keyed `visual.transform.x/y` (canvas
 * fractions); in/out animations and transitions are not part of the path.
 */
import { evaluateProperty, upsertKeyframe } from '../model/keyframes'
import type { Micros } from '../model/time'
import type { Clip, VisualClip } from '../model/types'

const PX = 'visual.transform.x'
const PY = 'visual.transform.y'

export interface MotionPath {
  /** Canvas px, in time order. */
  points: { x: number; y: number }[]
  /** One per distinct position-key time (clip-local µs). */
  keys: { time: Micros; x: number; y: number }[]
}

/** Times (clip-local, sorted, merged within 1 ms) that hold an X or Y position key. */
export function positionKeyTimes(clip: Clip): Micros[] {
  const times = [...(clip.keyframes[PX] ?? []), ...(clip.keyframes[PY] ?? [])].map((k) => k.time).sort((a, b) => a - b)
  const out: Micros[] = []
  for (const t of times) if (!out.length || t - out[out.length - 1] > 1000) out.push(t)
  return out
}

/** The path, or null when the position is not animated (fewer than two key times). */
export function motionPath(clip: Clip, canvasW: number, canvasH: number, steps = 96): MotionPath | null {
  if (!('visual' in clip)) return null
  const keyTimes = positionKeyTimes(clip)
  if (keyTimes.length < 2) return null
  const at = (t: Micros) => ({ x: (evaluateProperty(clip, PX, t) ?? 0.5) * canvasW, y: (evaluateProperty(clip, PY, t) ?? 0.5) * canvasH })
  const t0 = keyTimes[0]
  const t1 = keyTimes[keyTimes.length - 1]
  const times = new Set<Micros>(keyTimes)
  for (let i = 0; i <= steps; i++) times.add(Math.round(t0 + ((t1 - t0) * i) / steps))
  const sorted = [...times].sort((a, b) => a - b)
  return { points: sorted.map(at), keys: keyTimes.map((time) => ({ time, ...at(time) })) }
}

/**
 * Move the position key at clip-local `time` to canvas fractions (x, y): both
 * X and Y get a key there (keeping the easing of the segment it splits).
 */
export function moveMotionKey(clip: VisualClip, time: Micros, x: number, y: number): void {
  for (const [path, v] of [
    [PX, x],
    [PY, y]
  ] as const) {
    const keys = clip.keyframes[path]
    const easing = keys?.find((k) => Math.abs(k.time - time) <= 1000)?.easing ?? keys?.filter((k) => k.time < time).pop()?.easing ?? 'linear'
    upsertKeyframe(clip.keyframes, path, time, v, easing)
  }
}
