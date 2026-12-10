/**
 * Audio clip actions on the timeline selection (batch 3E):
 *  - Crossfade (AU-006): equal-power crossfade at the cuts of the selected
 *    touching audio clips (core/audio/crossfade.ts).
 *  - Sync audio to video (AU-060): line separately recorded audio up with the
 *    selected camera clip by waveform (main `analysis:syncAngles`, the
 *    multicam cross-correlation), optionally muting the camera's own audio.
 * Both are commands (`crossfadeAudio`, `syncAudioToVideo`) and clip-menu items.
 */
import { crossfadeSelection } from '@core/audio/crossfade'
import { SYNC_CONFIDENT, syncClipToReference } from '@core/audio/syncClips'
import { exportSourcePath } from '@core/model/mediaPaths'
import type { AudioClip, Id, Project, VideoClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'

export function crossfadeSelectedAudio(ids: readonly Id[] = editorStore.getState().selection.clipIds): boolean {
  const r = editorStore.getState().apply('Audio crossfade', (p) => crossfadeSelection(p, ids))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  return true
}

/** The camera clip and the audio clips a sync acts on, or null. */
export function syncTargets(p: Project, ids: readonly Id[]): { video: VideoClip; audio: AudioClip[] } | null {
  const clips = ids.map((id) => p.clips[id])
  const videos = clips.filter((c): c is VideoClip => c?.type === 'video')
  const audio = clips.filter((c): c is AudioClip => c?.type === 'audio')
  if (videos.length !== 1 || !audio.length) return null
  if (!p.media[videos[0].mediaId]?.hasAudio) return null
  return { video: videos[0], audio }
}

let syncing = false

export async function syncSelectedAudioToVideo(muteCamera = false, ids: readonly Id[] = editorStore.getState().selection.clipIds): Promise<boolean> {
  if (syncing) return false
  const st = editorStore.getState()
  const target = syncTargets(st.project, ids)
  if (!target) {
    toast('Select one video clip with sound and the audio clip(s) recorded with it', 'error')
    return false
  }
  const media = [target.video, ...target.audio].map((c) => st.project.media[c.mediaId])
  if (media.some((m) => !m || m.missing)) {
    toast('Relink the missing media first', 'error')
    return false
  }
  syncing = true
  toast('Matching the audio waveforms…', 'info')
  try {
    const r = await api.analysis.syncAngles(media.map((m) => exportSourcePath(m!)))
    if (!r.ok) {
      toast(r.error, 'error')
      return false
    }
    const res = editorStore.getState().apply(muteCamera ? 'Sync audio to video (mute camera)' : 'Sync audio to video', (p) => {
      target.audio.forEach((a, i) => syncClipToReference(p, target.video.id, a.id, r.value[i + 1].offsetSec, { muteReference: muteCamera }))
    })
    if (!res.ok) {
      toast(res.error, 'error')
      return false
    }
    const weak = r.value.slice(1).filter((x) => x.confidence < SYNC_CONFIDENT).length
    toast(weak ? `Synced, but ${weak} clip(s) did not match clearly; check the sync by ear.` : 'Audio synced to the video', weak ? 'error' : 'info')
    return true
  } finally {
    syncing = false
  }
}
