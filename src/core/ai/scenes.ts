/**
 * Scene detection / split by scene.
 *
 * Main runs FFmpeg's scene score over a clip's source span (`media:scenes`,
 * cached per file + span) and returns every frame whose score is noticeable:
 * the difference to the previous frame, 0..1. Here those scores become cut
 * points at a threshold, and the cut points are mapped onto the timeline
 * through the clip's speed, reverse and speed curve, so the split lands on the
 * first frame of each new shot.
 */
import { clipTimeForSource } from '../audio/speech'
import type { Micros } from '../model/time'
import type { AudibleClip, Id, Project } from '../model/types'
import { clipEnd, getTrack } from '../model/queries'
import { MIN_CLIP_DURATION, TimelineError, splitClip } from '../timeline/operations'

/** One frame's scene-change score: SOURCE µs of the frame and its score (0..1). */
export interface SceneScore {
  t: Micros
  score: number
}

export const DEFAULT_SCENE_THRESHOLD = 0.3
/** Shots shorter than this are not split off (flashes, flicker). */
export const MIN_SHOT_US: Micros = 400_000

/**
 * Source times where a new shot starts: frames scoring at least `threshold`,
 * at most one per `minShotUs` (the strongest wins).
 */
export function sceneCutTimes(scores: readonly SceneScore[], threshold = DEFAULT_SCENE_THRESHOLD, minShotUs: Micros = MIN_SHOT_US): Micros[] {
  const th = Math.min(1, Math.max(0.01, Number.isFinite(threshold) ? threshold : DEFAULT_SCENE_THRESHOLD))
  const hits = scores.filter((s) => Number.isFinite(s.t) && s.score >= th).sort((a, b) => a.t - b.t)
  const out: SceneScore[] = []
  for (const h of hits) {
    const last = out[out.length - 1]
    if (last && h.t - last.t < minShotUs) {
      if (h.score > last.score) out[out.length - 1] = h
    } else out.push(h)
  }
  return out.map((s) => s.t)
}

/** Timeline times at which `clip` should be split for the given source cut times (sorted, inside the clip). */
export function sceneSplitTimes(clip: AudibleClip, sourceCuts: readonly Micros[]): Micros[] {
  const out = new Set<Micros>()
  for (const s of sourceCuts) {
    const t = clipTimeForSource(clip, s)
    if (t == null) continue
    if (t - clip.start < MIN_CLIP_DURATION || clipEnd(clip) - t < MIN_CLIP_DURATION) continue
    out.add(t)
  }
  return [...out].sort((a, b) => a - b)
}

/**
 * Split a clip at timeline times (one undo step inside `apply`). Separated
 * audio of a video is split at the same times and each piece stays linked to
 * the video piece above it. Returns the ids of all video/audio pieces, in time order.
 */
export function splitClipAtTimes(p: Project, clipId: Id, times: readonly Micros[]): Id[] {
  const clip = p.clips[clipId]
  if (!clip) throw new TimelineError('Clip not found')
  if (getTrack(p, clip.trackId)?.locked) throw new TimelineError('Track is locked')
  const sorted = [...new Set(times)].sort((a, b) => b - a)
  const pieces: Id[] = [clip.id]
  const linked = clip.type === 'video' ? Object.values(p.clips).filter((c) => c.type === 'audio' && c.linkedClipId === clip.id).map((c) => c.id) : []
  // Split from the end so the left piece keeps the original id each time.
  for (const t of sorted) {
    const r = splitClip(p, clip.id, t)
    if (!r) continue
    pieces.push(r[1])
    for (const aid of [...linked]) {
      const a = p.clips[aid]
      if (!a || a.start >= t || clipEnd(a) <= t || getTrack(p, a.trackId)?.locked) continue
      const ra = splitClip(p, aid, t)
      if (ra) {
        const right = p.clips[ra[1]]
        if (right?.type === 'audio') right.linkedClipId = r[1]
      }
    }
  }
  return pieces.sort((a, b) => p.clips[a].start - p.clips[b].start)
}
