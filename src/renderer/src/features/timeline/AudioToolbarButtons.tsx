/** Timeline toolbar: record voice-over (AU-033) and audio-while-scrubbing toggle (AU-044). */
import { AudioLines, Mic } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import { runCommand } from '../../app/commands'
import { shortcutLabel } from './menus'
import { useAudioPrefs } from '../audio/audioPrefs'
import { useRecorderPhase } from '../audio/recorderBus'

export function AudioToolbarButtons() {
  const scrub = useAudioPrefs((s) => s.scrub)
  const phase = useRecorderPhase()
  const recording = phase !== 'idle'
  return (
    <>
      <IconButton
        icon={<Mic size={15} />}
        label={recording ? 'Stop recording' : 'Record voice-over at the playhead'}
        shortcut={shortcutLabel('recordVoiceover')}
        active={recording}
        className="timeline__record"
        onClick={() => runCommand('recordVoiceover')}
      />
      <IconButton
        icon={<AudioLines size={15} />}
        label={scrub ? 'Audio while scrubbing on' : 'Audio while scrubbing off'}
        shortcut={shortcutLabel('toggleAudioScrub')}
        active={scrub}
        className="timeline__scrub"
        onClick={() => runCommand('toggleAudioScrub')}
      />
    </>
  )
}
