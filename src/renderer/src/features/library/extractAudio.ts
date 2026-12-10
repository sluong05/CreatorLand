/**
 * Audio from a library video (AU-013 / MI-025):
 *  - "Add audio only to timeline": an audio clip that plays the video file's
 *    sound (same media, no copy), on an audio track at the playhead.
 *  - "Extract audio to library": main saves the sound as a lossless FLAC in
 *    Generated/Audio, imported as an audio item (Audio tab).
 */
import { createAudioClip } from '@core/model/factories'
import { addClip, findOrCreateTrackFor } from '@core/timeline/operations'
import type { MediaAsset } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { importPaths } from './importMedia'

export function canTakeAudio(m: MediaAsset): boolean {
  return m.kind === 'video' && !!m.hasAudio && !m.missing
}

/** Put only the sound of a video on an audio track at the playhead. Returns the clip id. */
export function addAudioOnlyToTimeline(media: MediaAsset): string | null {
  if (!canTakeAudio(media)) {
    toast(media.missing ? `${media.name} is missing. Relink it first.` : 'This video has no sound', 'error')
    return null
  }
  const st = editorStore.getState()
  const r = st.apply(`Add audio of ${media.name}`, (p) => {
    const probe = { ...createAudioClip(media, { trackId: '', start: st.playhead }), name: `${media.name} (audio)` }
    const track = findOrCreateTrackFor(p, 'audio', probe.start, probe.duration)
    return addClip(p, { ...probe, trackId: track.id }).id
  })
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  st.select([r.value])
  return r.value
}

/** Save a video's sound as an audio file in the library. Resolves to the new media (or null). */
export async function extractAudioToLibrary(media: MediaAsset): Promise<MediaAsset | null> {
  if (!canTakeAudio(media)) {
    toast(media.missing ? `${media.name} is missing. Relink it first.` : 'This video has no sound', 'error')
    return null
  }
  toast(`Extracting the sound of ${media.name}…`)
  const r = await api.audio.extract(media.path)
  if (!r.ok) {
    toast(`Could not extract the audio: ${r.error}`, 'error')
    return null
  }
  const [asset] = await importPaths([r.value])
  const out = asset ?? Object.values(editorStore.getState().project.media).find((m) => m.path === r.value) ?? null
  if (out) toast(`${out.name} added to the library (Audio)`, 'success')
  return out
}
