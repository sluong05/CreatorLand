/**
 * "Sync audio to video" (AU-060): line up a separately recorded audio clip
 * (external mic / recorder) with a camera clip, using the offset that
 * `core/audio/sync.ts` finds by cross-correlating the two recordings
 * (main: `analysis:syncAngles([camera, audio])`).
 *
 * Offset convention (as `findOffset`): `offsetSec` = seconds to add to a time
 * in the audio file to get the same moment in the camera file
 * (cameraSource = audioSource + offset).
 */
import type { Micros } from '../model/time'
import type { Id, Project } from '../model/types'
import { clipEnd, isRangeFree } from '../model/queries'
import { MIN_CLIP_DURATION, TimelineError, findOrCreateTrackFor } from '../timeline/operations'

/** Below this `SyncResult.confidence` the match is reported as uncertain. */
export const SYNC_CONFIDENT = 1.3

function plainSpeed(c: { speed: number; reverse: boolean; speedCurve?: unknown; freezeFrame?: unknown }): boolean {
  return c.speed === 1 && !c.reverse && !c.speedCurve && !c.freezeFrame
}

export interface SyncPlacement {
  start: Micros
  sourceIn: Micros
  duration: Micros
  trackId: Id
}

/**
 * Move `clipId` (an audio clip) so its sound lines up with `refId` (a video
 * clip). When the aligned start would fall before 0 the clip's head is
 * trimmed. The clip stays on its track when that has room, else goes to a
 * free (or new) audio track. `muteReference` mutes the camera clip's own
 * audio. Both clips must play at normal speed.
 */
export function syncClipToReference(p: Project, refId: Id, clipId: Id, offsetSec: number, opts: { muteReference?: boolean } = {}): SyncPlacement {
  const ref = p.clips[refId]
  const clip = p.clips[clipId]
  if (!ref || ref.type !== 'video') throw new TimelineError('Select the camera (video) clip to sync to')
  if (!clip || clip.type !== 'audio') throw new TimelineError('Select the separately recorded audio clip')
  if (!Number.isFinite(offsetSec)) throw new TimelineError('No sync offset was found')
  if (!plainSpeed(ref) || !plainSpeed(clip)) throw new TimelineError('Set both clips to normal speed (1×, forwards) before syncing')
  const track = p.tracks.find((t) => t.id === clip.trackId)
  if (track?.locked || p.tracks.find((t) => t.id === ref.trackId)?.locked) throw new TimelineError('Unlock the track first')
  const off = Math.round(offsetSec * 1e6)
  let start = ref.start + clip.sourceIn - ref.sourceIn + off
  let sourceIn = clip.sourceIn
  let duration = clip.duration
  if (start < 0) {
    sourceIn -= start
    duration += start
    start = 0
  }
  if (duration < MIN_CLIP_DURATION) throw new TimelineError('The audio ends before the timeline starts once synced; move the video later first')
  const ignore = new Set([clip.id])
  const trackId = isRangeFree(p, clip.trackId, start, duration, ignore)
    ? clip.trackId
    : (() => {
        // Look for room elsewhere without counting the clip itself.
        delete p.clips[clip.id]
        try {
          return findOrCreateTrackFor(p, 'audio', start, duration).id
        } finally {
          p.clips[clip.id] = clip
        }
      })()
  clip.start = start
  clip.sourceIn = sourceIn
  clip.duration = duration
  clip.trackId = trackId
  if (opts.muteReference) ref.audio.muted = true
  // Transitions/crossfades on the moved clip no longer join touching clips.
  for (const [id, tr] of Object.entries(p.transitions)) {
    if (tr.fromClipId !== clip.id && tr.toClipId !== clip.id) continue
    const a = p.clips[tr.fromClipId]
    const b = p.clips[tr.toClipId]
    if (!a || !b || a.trackId !== b.trackId || clipEnd(a) !== b.start) delete p.transitions[id]
  }
  return { start, sourceIn, duration, trackId }
}
