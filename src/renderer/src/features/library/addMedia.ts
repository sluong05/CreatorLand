import { createClipForMedia } from '@core/model/factories'
import { addClip, findOrCreateTrackFor } from '@core/timeline/operations'
import type { MediaAsset } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

/** Insert a clip for `media` at the playhead on the first free compatible track. */
export function addMediaToTimeline(media: MediaAsset): void {
  if (media.missing) {
    toast(`${media.name} is missing. Relink it first.`, 'error')
    return
  }
  const st = editorStore.getState()
  const r = st.apply(`Add ${media.name}`, (p) => {
    const probe = createClipForMedia(media, { trackId: '', start: st.playhead })
    const track = findOrCreateTrackFor(p, probe.type, probe.start, probe.duration)
    return addClip(p, { ...probe, trackId: track.id }).id
  })
  if (r.ok) st.select([r.value])
  else toast(r.error, 'error')
}
