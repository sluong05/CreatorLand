/** Reset button on an audio panel section (AU-019): one undo step, disabled at defaults. */
import { RotateCcw } from 'lucide-react'
import { audioSectionIsDefault, resetAudioSection, type AudioSection } from '@core/audio/operations'
import type { Id } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'

const NAMES: Record<AudioSection, string> = { pan: 'pan and channels', enhance: 'enhance', eq: 'equalizer' }

export function AudioSectionReset({ clipId, section }: { clipId: Id; section: AudioSection }) {
  const atDefault = useEditor((s) => {
    const c = s.project.clips[clipId]
    return !c || !('audio' in c) || audioSectionIsDefault(c as never, section)
  })
  return (
    <span className="group-reset" data-testid={`reset-audio-${section}`}>
      <IconButton
        icon={<RotateCcw size={12} />}
        label={`Reset ${NAMES[section]}`}
        disabled={atDefault}
        onClick={() => {
          const r = editorStore.getState().apply(`Reset ${NAMES[section]}`, (p) => void resetAudioSection(p, [clipId], section))
          if (!r.ok) toast(r.error, 'error')
        }}
      />
    </span>
  )
}
