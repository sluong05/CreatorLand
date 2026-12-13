/**
 * One-click freeze frame (CapCut-style).
 *
 * `insertFreezeFrame` takes the video clip under timeline time `t`, splits it
 * there and inserts a held-frame clip (`freezeFrame: true`) showing exactly
 * the source frame that was on screen at `t`. Everything after `t` on the same
 * track ripples right by the hold length, so nothing is overwritten. If the
 * clip's audio was separated into a linked audio clip, that clip is split and
 * rippled the same way so picture and sound stay in sync (the hold is silent).
 *
 * `setFreezeDuration` changes a freeze clip's length and ripples the rest of
 * its track by the difference.
 *
 * Like every op in core/timeline, these MUTATE the project and are meant to
 * run inside `editorStore.apply`.
 */
import { cloneModel, createId } from '../model/ids'
import { interpolateKeyframes, setPath } from '../model/keyframes'
import { clipEnd, clipsOnTrack, getTrack } from '../model/queries'
import { sourceTimeAt } from '../composition/resolve'
import type { Micros } from '../model/time'
import type { AudioClip, Id, Project, VideoClip } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, pruneTransitions, splitClip } from './operations'

/** Default hold length of a new freeze frame (3 s, like CapCut). */
export const DEFAULT_FREEZE_DURATION: Micros = 3_000_000
/** Longest hold the length field allows (10 minutes). */
export const MAX_FREEZE_DURATION: Micros = 600_000_000

/**
 * The video clip a freeze at `t` applies to: a selected video clip under `t`
 * if there is one, else the top-most enabled video clip under `t` on an
 * unlocked track. Null when no video is under the playhead.
 */
export function freezeTarget(p: Project, t: Micros, selected: readonly Id[] = []): VideoClip | null {
  const under = (id: Id): VideoClip | null => {
    const c = p.clips[id]
    if (!c || c.type !== 'video' || !(c.start <= t && t < clipEnd(c))) return null
    return getTrack(p, c.trackId)?.locked ? null : c
  }
  for (const id of selected) {
    const c = under(id)
    if (c) return c
  }
  for (const track of p.tracks) {
    if (track.locked || track.hidden) continue
    for (const c of clipsOnTrack(p, track.id)) {
      const v = under(c.id)
      if (v && v.enabled) return v
    }
  }
  return null
}

/** Shift every clip on `trackId` that starts at or after `from` by `delta`. */
function rippleTrack(p: Project, trackId: Id, from: Micros, delta: Micros, except?: Id): void {
  for (const c of clipsOnTrack(p, trackId)) if (c.id !== except && c.start >= from) c.start += delta
}

export interface FreezeResult {
  /** The new freeze-frame clip. */
  freezeId: Id
  /** Where it starts on the timeline. */
  start: Micros
}

/**
 * Insert a `duration`-long freeze of the frame at `t` from video clip `clipId`.
 * Splits the clip at `t` (or inserts before/after it when `t` is within 1 ms
 * of an edge) and ripples the rest of the track right.
 */
export function insertFreezeFrame(p: Project, clipId: Id, t: Micros, duration: Micros = DEFAULT_FREEZE_DURATION): FreezeResult {
  const c = p.clips[clipId]
  if (!c) throw new TimelineError(`Clip ${clipId} not found`)
  if (c.type !== 'video') throw new TimelineError('Freeze frame needs a video clip')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  if (!(c.start <= t && t < clipEnd(c))) throw new TimelineError('The playhead is not over that clip')
  const hold = Math.round(Math.min(MAX_FREEZE_DURATION, Math.max(MIN_CLIP_DURATION, duration)))
  const offset = t - c.start
  const media = p.media[c.mediaId]
  const sourceFrame = sourceTimeAt(c, t, media)

  // Build the held clip from the original before splitting changes it.
  const freeze = cloneModel(c)
  freeze.id = createId('clp')
  freeze.name = `${c.name} (freeze)`
  freeze.freezeFrame = true
  freeze.sourceIn = sourceFrame
  freeze.speed = 1
  freeze.reverse = false
  freeze.speedCurve = null
  freeze.tracking = null
  freeze.ballTrack = null
  freeze.trackingLink = null
  freeze.groupId = null
  freeze.duration = hold
  freeze.visual.animationIn = null
  freeze.visual.animationOut = null
  freeze.audio.fadeIn = 0
  freeze.audio.fadeOut = 0
  // Bake animated values as they were at the frozen moment: the hold is a still.
  for (const [path, keys] of Object.entries(c.keyframes)) {
    const v = keys.length ? interpolateKeyframes(keys, offset) : undefined
    if (v !== undefined) setPath(freeze, path, v)
  }
  freeze.keyframes = {}

  // Where the hold goes, and the clip that should follow it.
  let at: Micros
  let after: Id | null
  if (offset < MIN_CLIP_DURATION) {
    at = c.start
    after = c.id
  } else if (c.duration - offset < MIN_CLIP_DURATION) {
    at = clipEnd(c)
    after = null
  } else {
    const r = splitClip(p, c.id, t)
    if (!r) throw new TimelineError('Could not split the clip there')
    at = t
    after = r[1]
  }

  // Linked (separated) audio: split at the same moment and ripple its track too.
  if (c.audioDetached) {
    const linked = Object.values(p.clips).find((a): a is AudioClip => a.type === 'audio' && a.linkedClipId === c.id && a.start < at && at < clipEnd(a))
    if (linked && !getTrack(p, linked.trackId)?.locked) {
      const r = splitClip(p, linked.id, at)
      if (r) (p.clips[r[1]] as AudioClip).linkedClipId = after ?? c.id
      rippleTrack(p, linked.trackId, at, hold)
    } else if (!linked) {
      // Audio that starts exactly at the cut (or later) on its own track just moves along.
      for (const a of Object.values(p.clips))
        if (a.type === 'audio' && a.linkedClipId === c.id && a.start >= at && !getTrack(p, a.trackId)?.locked) a.start += hold
    }
  }

  rippleTrack(p, c.trackId, at, hold)
  freeze.start = at
  p.clips[freeze.id] = freeze

  // A transition that led into the clip at the insertion point now leads into the hold;
  // one that left the clip before the hold (insert-after case) now leaves the hold.
  for (const tr of Object.values(p.transitions)) {
    if (after && tr.toClipId === after && offset < MIN_CLIP_DURATION) tr.toClipId = freeze.id
    if (!after && tr.fromClipId === c.id) tr.fromClipId = freeze.id
  }
  pruneTransitions(p)
  return { freezeId: freeze.id, start: at }
}

/** Change a freeze-frame clip's length; later clips on its track ripple by the difference. */
export function setFreezeDuration(p: Project, clipId: Id, duration: Micros): void {
  const c = p.clips[clipId]
  if (!c || c.type !== 'video' || !c.freezeFrame) throw new TimelineError('Not a freeze frame')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  const next = Math.round(Math.min(MAX_FREEZE_DURATION, Math.max(MIN_CLIP_DURATION, duration)))
  const delta = next - c.duration
  if (!delta) return
  const end = clipEnd(c)
  c.duration = next
  rippleTrack(p, c.trackId, end, delta, c.id)
}
