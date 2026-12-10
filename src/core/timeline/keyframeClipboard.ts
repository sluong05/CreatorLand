/**
 * Keyframe copy / paste (KF-010). Copying captures the selected keys as
 * (property, time relative to the earliest key, value, interpolation);
 * pasting writes them onto a clip starting at a clip-local time, so the same
 * relative animation plays there. Paste mutates a project draft (run inside
 * `editorStore.apply`).
 */
import { getPath } from '../model/keyframes'
import type { Micros } from '../model/time'
import type { BezierHandles, Clip, Easing, Id, Project } from '../model/types'
import { addKeyframes, type KeyframeRef } from './keyframeOps'
import { TimelineError } from './operations'

export interface CopiedKeyframe {
  path: string
  /** µs after the earliest copied key. */
  rel: Micros
  value: number
  easing: Easing
  bezier?: BezierHandles
}

/** Snapshot of `refs` on `clip` (unknown refs are skipped). Sorted by time. */
export function copyKeyframes(clip: Clip, refs: readonly KeyframeRef[]): CopiedKeyframe[] {
  const found: { path: string; time: Micros; value: number; easing: Easing; bezier?: BezierHandles }[] = []
  for (const r of refs) {
    const k = clip.keyframes[r.path]?.find((x) => x.id === r.id)
    if (k) found.push({ path: r.path, time: k.time, value: k.value, easing: k.easing, bezier: k.bezier ? ([...k.bezier] as BezierHandles) : undefined })
  }
  if (!found.length) return []
  const t0 = Math.min(...found.map((f) => f.time))
  return found
    .map(({ time, ...rest }) => ({ ...rest, rel: time - t0 }))
    .sort((a, b) => a.rel - b.rel || a.path.localeCompare(b.path))
}

export interface PasteKeyframesResult {
  /** Keys written. */
  pasted: number
  /** Keys skipped: the property doesn't exist on this clip, or the key would land past the clip's end. */
  skipped: number
}

/** Paste copied keys onto `clipId` so the earliest lands at clip-local `local`. */
export function pasteKeyframes(p: Project, clipId: Id, keys: readonly CopiedKeyframe[], local: Micros): PasteKeyframesResult {
  const c = p.clips[clipId]
  if (!c) throw new TimelineError('Clip not found')
  if (!keys.length) throw new TimelineError('No keyframes copied')
  if (local < 0 || local > c.duration) throw new TimelineError('Put the playhead over the clip to paste keyframes')
  let pasted = 0
  let skipped = 0
  for (const k of keys) {
    const t = Math.round(local + k.rel)
    // Colour paths are created on demand by addKeyframes; others must exist on this clip type.
    if (t > c.duration || (!k.path.startsWith('visual.color.') && getPath(c, k.path) === undefined) || (k.path.startsWith('visual.color.') && !('visual' in c))) {
      skipped++
      continue
    }
    const [key] = addKeyframes(p, clipId, [k.path], t, { values: { [k.path]: k.value }, easing: k.easing })
    if (k.bezier) key.bezier = [...k.bezier] as BezierHandles
    pasted++
  }
  if (!pasted) throw new TimelineError(skipped ? 'None of the copied properties fit this clip here' : 'Nothing pasted')
  return { pasted, skipped }
}
