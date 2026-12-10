import { Repeat } from 'lucide-react'
import { IconButton } from '../../ui/IconButton'
import { usePreviewSettings } from './previewSettings'
import { runCommand } from '../../app/commands'
import { formatCombo, getShortcuts } from '../../platform/shortcuts'

/** Transport toggle for loop playback (UI-019); the state persists in preview settings. */
export function LoopButton() {
  const loop = usePreviewSettings((s) => s.loop === true)
  const combo = getShortcuts().toggleLoop?.[0]
  return (
    <span data-testid="transport-loop" data-on={loop ? '1' : '0'} style={{ display: 'contents' }}>
      <IconButton icon={<Repeat size={15} />} label={loop ? 'Loop playback: on' : 'Loop playback: off'} shortcut={combo ? formatCombo(combo) : undefined} active={loop} onClick={() => runCommand('toggleLoop')} />
    </span>
  )
}
