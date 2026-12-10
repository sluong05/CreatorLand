/** Clip-menu entries for the batch 3E audio actions (registered by TimelinePanel's import). */
import type { MenuEntry } from '../../ui/ContextMenu'
import { crossfadeTargets } from '@core/audio/crossfade'
import { clipMenu, shortcutLabel } from '../timeline/menus'
import { crossfadeSelectedAudio, syncSelectedAudioToVideo, syncTargets } from './audioClipActions'

clipMenu.register(
  'audio-3e',
  ({ ids, project }) => {
    const items: MenuEntry[] = []
    if (crossfadeTargets(project, ids).length)
      items.push({ label: 'Crossfade', shortcut: shortcutLabel('crossfadeAudio'), testId: 'clip-menu-crossfade', onSelect: () => void crossfadeSelectedAudio(ids) })
    if (syncTargets(project, ids)) {
      items.push({ label: 'Sync audio to video', testId: 'clip-menu-sync-audio', onSelect: () => void syncSelectedAudioToVideo(false, ids) })
      items.push({ label: 'Sync audio to video and mute camera', testId: 'clip-menu-sync-audio-mute', onSelect: () => void syncSelectedAudioToVideo(true, ids) })
    }
    return items
  },
  32
)
