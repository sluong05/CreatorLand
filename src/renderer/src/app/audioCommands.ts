/**
 * Audio commands added in batch 2D: add a beat at the playhead (AU-037),
 * toggle audio scrubbing (AU-044) and start/stop a voice-over recording from
 * anywhere (AU-033). `runCommand` (commands.ts) routes these ids here.
 */
import { beatTargetAt, addManualBeat } from '@core/beats/beatOps'
import { formatTimecode } from '@core/model/time'
import { editorStore } from '../state/editor'
import { toast, useUi } from '../state/ui'
import type { CommandId } from '../platform/shortcuts'
import { useAudioPrefs } from '../features/audio/audioPrefs'
import { requestRecorderToggle } from '../features/audio/recorderBus'
import '../features/audio/audioTestHooks'
import { snapCutsNow } from '../features/motion/beatSync'
import { crossfadeSelectedAudio, syncSelectedAudioToVideo } from '../features/audio/audioClipActions'

export const AUDIO_COMMANDS = ['addBeat', 'snapCutsToBeats', 'toggleAudioScrub', 'recordVoiceover', 'crossfadeAudio', 'syncAudioToVideo'] as const satisfies readonly CommandId[]

export type AudioCommandId = (typeof AUDIO_COMMANDS)[number]

export const audioCommandLabels: Record<AudioCommandId, string> = {
  addBeat: 'Add beat at playhead (tap while playing)',
  snapCutsToBeats: 'Snap cuts to the beat of the music',
  toggleAudioScrub: 'Toggle audio while scrubbing',
  recordVoiceover: 'Record voice-over / stop recording',
  crossfadeAudio: 'Crossfade the selected touching audio clips',
  syncAudioToVideo: 'Sync selected audio to the selected video by waveform'
}

const SET = new Set<string>(AUDIO_COMMANDS)
export function isAudioCommand(cmd: CommandId): cmd is AudioCommandId {
  return SET.has(cmd)
}

/** Add a beat at the playhead on the selected (or the music) clip under it. Works while playing. */
export function addBeatAtPlayhead(): boolean {
  const st = editorStore.getState()
  const t = st.playhead
  const clip = beatTargetAt(st.project, t, st.selection.clipIds)
  if (!clip) {
    toast('Put the playhead over a clip with sound to add a beat')
    return false
  }
  const r = st.apply('Add beat', (p) => addManualBeat(p, clip.id, t))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  if (!st.playing) toast(`Beat added at ${formatTimecode(t, st.project.settings.fps)}`)
  return true
}

export function runAudioCommand(cmd: AudioCommandId): void {
  switch (cmd) {
    case 'addBeat':
      return void addBeatAtPlayhead()
    case 'snapCutsToBeats':
      return void snapCutsNow()
    case 'toggleAudioScrub': {
      const on = !useAudioPrefs.getState().scrub
      useAudioPrefs.getState().set({ scrub: on })
      return toast(on ? 'Audio while scrubbing on' : 'Audio while scrubbing off')
    }
    case 'recordVoiceover':
      useUi.getState().setLibraryTab('audio')
      return requestRecorderToggle()
    case 'crossfadeAudio':
      return void crossfadeSelectedAudio()
    case 'syncAudioToVideo':
      return void syncSelectedAudioToVideo(false)
  }
}
