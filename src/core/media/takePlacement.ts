/**
 * Where a screen / camera take goes (MI-023 / MI-024): at the playhead on a
 * new video track at the top (so it never pushes or covers existing clips),
 * with its sound as the clip's own audio.
 */
import type { Micros } from '../model/time'
import type { Id, MediaAsset, Project } from '../model/types'
import { createClipForMedia } from '../model/factories'
import { TimelineError, addClip, addTrack } from '../timeline/operations'

export function placeTake(p: Project, media: MediaAsset, at: Micros, kind: 'screen' | 'camera'): Id {
  if (!p.media[media.id]) throw new TimelineError('The recording is not in the project')
  if (media.kind !== 'video') throw new TimelineError('The recording has no picture')
  const track = addTrack(p, 'video', 0, kind === 'screen' ? 'Screen recording' : 'Camera')
  const clip = createClipForMedia(media, { trackId: track.id, start: Math.max(0, Math.round(at)) })
  return addClip(p, clip).id
}
