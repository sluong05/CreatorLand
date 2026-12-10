/**
 * Photo slideshow builder (PH-022): many photos in one step, laid back to back
 * on their own video track with a length each, optionally cut to the beats of
 * a music clip, a slow pan-and-zoom on each photo, and the same transition on
 * every cut. Use inside editorStore.apply (one undo step). MUTATES the project.
 */
import { secondsToUs, type Micros } from '../model/time'
import type { Id, Project, TransitionType } from '../model/types'
import { createId } from '../model/ids'
import { placeMediaSequence } from './placement'
import { applyTransitionToAll } from './transitions'
import { cutToBeats } from '../beats/beatOps'
import { TimelineError } from './operations'

export interface SlideshowOptions {
  /** Timeline time of the first photo. */
  start: Micros
  /** Length of each photo (ignored when cut to beats). */
  photoDuration: Micros
  /** Transition on every cut, or null for hard cuts. */
  transition: { type: TransitionType; duration: Micros } | null
  /** Slow zoom in / out alternating from photo to photo ("Ken Burns"). */
  motion: boolean
  /** Cut each photo to the beats of this music clip (beats detected), N beats per photo. */
  music?: { clipId: Id; beatsPerPhoto: number } | null
}

export const SLIDESHOW_LIMITS = { minPhoto: secondsToUs(0.2), maxPhoto: secondsToUs(60), maxPhotos: 1000 }

/** Build the slideshow; returns the new clip ids in order. */
export function buildSlideshow(p: Project, mediaIds: readonly Id[], o: SlideshowOptions): Id[] {
  const photos = mediaIds.map((id) => p.media[id]).filter((m) => m && m.kind === 'image')
  if (photos.length < 2) throw new TimelineError('Pick at least two photos')
  if (photos.length > SLIDESHOW_LIMITS.maxPhotos) throw new TimelineError(`A slideshow takes at most ${SLIDESHOW_LIMITS.maxPhotos} photos`)
  if (!(o.photoDuration >= SLIDESHOW_LIMITS.minPhoto && o.photoDuration <= SLIDESHOW_LIMITS.maxPhoto)) throw new TimelineError('Photo length must be between 0.2 and 60 seconds')
  const ids = placeMediaSequence(p, photos, Math.max(0, Math.round(o.start)), { newTrack: 'above' })
  for (const id of ids) {
    const c = p.clips[id]
    if (c.type !== 'image') continue
    for (const [path, keys] of Object.entries(c.keyframes)) c.keyframes[path] = keys.filter((k) => k.time <= o.photoDuration)
    c.duration = Math.round(o.photoDuration)
  }
  // Re-pack back to back with the new lengths.
  let t = Math.max(0, Math.round(o.start))
  for (const id of ids) {
    p.clips[id].start = t
    t += p.clips[id].duration
  }
  if (o.music) cutToBeats(p, ids, o.music.clipId, { beatsPerClip: Math.max(1, Math.round(o.music.beatsPerPhoto)) })
  if (o.motion) {
    ids.forEach((id, i) => {
      const c = p.clips[id]
      if (c.type !== 'image') return
      const s = c.visual.transform.scaleX
      const [a, b] = i % 2 === 0 ? [s, s * 1.12] : [s * 1.12, s]
      const key = (time: Micros, value: number) => ({ id: createId('kf'), time, value, easing: 'linear' as const })
      for (const path of ['visual.transform.scaleX', 'visual.transform.scaleY']) c.keyframes[path] = [key(0, a), key(c.duration, b)]
    })
  }
  if (o.transition) applyTransitionToAll(p, p.clips[ids[0]].trackId, o.transition.type, Math.round(o.transition.duration))
  return ids
}
