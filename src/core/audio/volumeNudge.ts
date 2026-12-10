/**
 * KB-024: nudge clip volume by a few tenths of a dB from the keyboard. The
 * change is applied to `audio.volume` (linear gain) at the playhead: a
 * keyframed volume gets a key there, a plain one changes for the whole clip.
 * Like every core op, this MUTATES the project.
 */
import { evaluateProperty, keyframeAt, upsertKeyframe } from '../model/keyframes'
import { getTrack, isAudibleClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { Id, Project } from '../model/types'
import { MAX_CLIP_GAIN } from './limiter'

/** Gain a fully silent clip starts from when it is raised (-60 dB). */
const FLOOR_GAIN = 0.001

/** Volume in dB for display (-Infinity for silence). */
export function gainToDb(g: number): number {
  return g > 0 ? 20 * Math.log10(g) : -Infinity
}

/**
 * Change the volume of the audible clips `ids` by `db` decibels at timeline
 * time `playhead`. Returns the new gain of the first changed clip, or null when
 * no clip could change (none audible, all locked).
 */
export function nudgeVolumeDb(p: Project, ids: readonly Id[], db: number, playhead: Micros): number | null {
  if (!Number.isFinite(db)) return null
  const factor = Math.pow(10, db / 20)
  let first: number | null = null
  for (const id of ids) {
    const c = p.clips[id]
    if (!c || !isAudibleClip(c) || getTrack(p, c.trackId)?.locked) continue
    const local = Math.max(0, Math.min(c.duration, playhead - c.start))
    const cur = evaluateProperty(c, 'audio.volume', local) ?? c.audio.volume
    const base = cur > 0 ? cur : db > 0 ? FLOOR_GAIN : 0
    const next = Math.min(MAX_CLIP_GAIN, Math.max(0, base * factor))
    const keys = c.keyframes['audio.volume']
    if (keys && keys.length) {
      const k = keyframeAt(keys, local)
      if (k) k.value = next
      else upsertKeyframe(c.keyframes, 'audio.volume', local, next, keys.filter((x) => x.time < local).pop()?.easing ?? 'linear')
    } else c.audio.volume = next
    first ??= next
  }
  return first
}
