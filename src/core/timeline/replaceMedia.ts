/**
 * Replace a clip's footage (CapCut "Replace"): the clip keeps its place, length,
 * effects, filters, masks, keyframes, transitions and animations, but plays a
 * different media file. Used by edit templates (dropping new clips into a
 * template's placeholders) and by the clip context menu.
 *
 * Footage-specific data (motion tracking, follow-cam, stabilization, multicam,
 * separated audio) belongs to the OLD file and is removed. Visual clips accept
 * video or images; audio clips accept anything with sound. When the new video
 * is shorter than the clip, the clip is shortened and a warning is returned.
 *
 * Like every op in core/timeline, this MUTATES the project.
 */
import { createAudioProps } from '../model/factories'
import { getTrack } from '../model/queries'
import { usToSeconds, type Micros } from '../model/time'
import type { AudioClip, Clip, Id, ImageClip, MediaAsset, Project, VideoClip } from '../model/types'
import { MIN_CLIP_DURATION, TimelineError, pruneTransitions, trimClipEnd } from './operations'

export interface ReplaceResult {
  /** Set when the new footage was too short and the clip had to be shortened. */
  warning?: string
  /** How much shorter the clip got (µs), 0 if it kept its length. */
  shortenedBy: Micros
}

/** Can `media` replace the footage of `clip`? */
export function canReplaceWith(clip: Clip, media: MediaAsset): boolean {
  if (clip.type === 'video' || clip.type === 'image') return media.kind === 'image' || (media.kind === 'video' && media.hasVideo)
  if (clip.type === 'audio') return media.hasAudio
  return false
}

const POSITION_KEYS = ['visual.transform.x', 'visual.transform.y']

/**
 * Point clip `clipId` at `media` (which must already be in `p.media`).
 * The clip keeps its id, so transitions and groups survive.
 */
export function replaceClipMedia(p: Project, clipId: Id, mediaId: Id): ReplaceResult {
  const old = p.clips[clipId]
  if (!old) throw new TimelineError(`Clip ${clipId} not found`)
  if (getTrack(p, old.trackId)?.locked) throw new TimelineError('Track is locked')
  const media = p.media[mediaId]
  if (!media) throw new TimelineError('That media is not in the project')
  if (!canReplaceWith(old, media)) {
    throw new TimelineError(old.type === 'audio' ? 'Pick a file with sound to replace an audio clip' : old.type === 'video' || old.type === 'image' ? 'Pick a video or photo to replace this clip' : 'Only video, photo and audio clips can be replaced')
  }

  // Separated sound of the old footage goes away with it.
  if (old.type === 'video' && old.audioDetached) {
    for (const c of Object.values(p.clips)) if (c.type === 'audio' && c.linkedClipId === old.id) delete p.clips[c.id]
  }
  // Layers that followed the old footage's motion track stop following (their keys stay).
  for (const c of Object.values(p.clips)) if (c.trackingLink?.sourceClipId === old.id) c.trackingLink = null

  const keyframes = { ...old.keyframes }
  if (old.type === 'video' && old.followCam) for (const k of POSITION_KEYS) delete keyframes[k]
  const base = { id: old.id, trackId: old.trackId, name: media.name, start: old.start, duration: old.duration, enabled: old.enabled, groupId: old.groupId, keyframes, trackingLink: old.trackingLink ?? null }

  let next: Clip
  if (old.type === 'audio') {
    next = { ...base, type: 'audio', mediaId: media.id, sourceIn: 0, speed: old.speed, reverse: old.reverse, speedCurve: old.speedCurve ?? null, audio: old.audio, linkedClipId: null } satisfies AudioClip
  } else if (media.kind === 'image') {
    const visual = old.type === 'video' || old.type === 'image' ? old.visual : null
    next = { ...base, type: 'image', mediaId: media.id, visual: visual! } satisfies ImageClip
  } else {
    const wasVideo = old.type === 'video' ? old : null
    next = {
      ...base,
      type: 'video',
      mediaId: media.id,
      sourceIn: 0,
      speed: wasVideo?.speed ?? 1,
      reverse: wasVideo?.reverse ?? false,
      speedCurve: wasVideo?.speedCurve ?? null,
      visual: (old as VideoClip | ImageClip).visual,
      audio: wasVideo?.audio ?? createAudioProps(),
      audioDetached: !media.hasAudio,
      freezeFrame: wasVideo?.freezeFrame ?? false,
      ...(wasVideo?.slowMo ? { slowMo: wasVideo.slowMo } : {}),
      ...(wasVideo?.noiseReduction ? { noiseReduction: wasVideo.noiseReduction } : {}),
      ...(wasVideo?.deflicker ? { deflicker: wasVideo.deflicker } : {})
    } satisfies VideoClip
  }
  if (!next.trackingLink) delete next.trackingLink
  if (!(next as VideoClip).speedCurve) delete (next as VideoClip).speedCurve
  p.clips[old.id] = next

  // Shorter footage: shorten the clip (keyframes/transitions follow).
  let shortenedBy = 0
  if (next.type !== 'image' && !(next.type === 'video' && next.freezeFrame)) {
    const fits = Math.floor(media.duration / next.speed)
    if (fits < next.duration) {
      if (fits < MIN_CLIP_DURATION) throw new TimelineError(`“${media.name}” is too short`)
      shortenedBy = next.duration - fits
      trimClipEnd(p, next.id, next.start + fits)
    }
  }
  pruneTransitions(p)
  return shortenedBy > 0
    ? { shortenedBy, warning: `“${media.name}” is ${usToSeconds(shortenedBy).toFixed(1)} s shorter than its slot, so the clip was shortened` }
    : { shortenedBy }
}

/**
 * The main-track clip a media drop at time `t` on track `trackId` would
 * replace (TL-047: drop with ⌥ held onto a main-track clip = Replace), or null.
 * Only video / photo clips on an unlocked main track (bottom-most video track).
 */
export function replaceDropTarget(p: Project, trackId: Id | null | undefined, t: Micros): VideoClip | ImageClip | null {
  if (!trackId) return null
  let main: Id | null = null
  for (let i = p.tracks.length - 1; i >= 0; i--) {
    const tr = p.tracks[i]
    if (tr.kind === 'video' && !tr.adjustment) {
      if (!tr.locked) main = tr.id
      break
    }
  }
  if (!main || trackId !== main) return null
  for (const c of Object.values(p.clips)) {
    if (c.trackId !== main || (c.type !== 'video' && c.type !== 'image')) continue
    if (c.start <= t && t < c.start + c.duration) return c
  }
  return null
}
