/** Ruler/playhead drag → short audio grains when "audio while scrubbing" is on (AU-044). */
import type { Micros } from '@core/model/time'
import { editorStore } from '../../state/editor'
import { playback } from '../preview/playback'
import { useAudioPrefs } from '../audio/audioPrefs'

export function scrubAudioAt(t: Micros): void {
  if (!useAudioPrefs.getState().scrub) return
  playback.scrub(editorStore.getState().project, t)
}
