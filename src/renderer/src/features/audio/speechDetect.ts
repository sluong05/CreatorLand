/**
 * Speech detection for speech-driven ducking (`audio:speech` in main, see
 * core/audio/speech.ts). Results are cached on the media asset with
 * `patchMedia` (derived data: no undo step), like loudness measurements.
 */
import { needsSpeech, SPEECH_VERSION } from '@core/audio/speech'
import type { MediaAsset, Project, SpeechAnalysis } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { api } from '../../platform/api'
import { exportAudioPath } from '../preview/render/mediaSource'

const running = new Map<string, Promise<SpeechAnalysis>>()

/** Detect (once) the speech in a media file's audio. Stores it on the asset when `store` is true. */
export function detectMediaSpeech(media: MediaAsset, store = true): Promise<SpeechAnalysis> {
  let job = running.get(media.id)
  if (!job) {
    job = (async () => {
      const r = await api.audio.speech(exportAudioPath(media))
      if (!r.ok) throw new Error(r.error)
      return { regions: r.value, version: SPEECH_VERSION }
    })()
    running.set(media.id, job)
    void job.then(
      () => running.delete(media.id),
      () => running.delete(media.id)
    )
  }
  return store
    ? job.then((s) => {
        if (editorStore.getState().project.media[media.id]) editorStore.getState().patchMedia(media.id, { speech: s })
        return s
      })
    : job
}

/**
 * A project whose speech clips' media all carry a speech analysis (detecting
 * the missing ones). Used by the offline mix so an export ducks exactly like
 * the preview even if the panel never analysed a file.
 */
export async function withDetectedSpeech(project: Project): Promise<Project> {
  const missing = new Map<string, MediaAsset>()
  for (const c of Object.values(project.clips)) {
    if ((c.type === 'audio' || c.type === 'video') && c.enabled && needsSpeech(project.media[c.mediaId], c)) missing.set(c.mediaId, project.media[c.mediaId])
  }
  if (!missing.size) return project
  const results = await Promise.all([...missing.values()].map((m) => detectMediaSpeech(m, false).then((s) => ({ id: m.id, s }), () => null)))
  const media = { ...project.media }
  for (const r of results) if (r) media[r.id] = { ...media[r.id], speech: r.s }
  return { ...project, media }
}
