/**
 * Clip menu entries added in stream 3A (registered into the shared clip menu):
 * layer order (VE-042), move to the main / an overlay track (VE-026), reset
 * all properties (VE-018) and removing clip markers (TL-034).
 */
import { clearClipMarkers } from '@core/timeline/clipMarkers'
import { canMoveToMain } from '@core/timeline/layerOrder'
import { mainTrack } from '@core/timeline/rippleInsert'
import { resettableGroups } from '@core/timeline/resetAll'
import type { MenuEntry } from '../../ui/ContextMenu'
import { runCommand } from '../../app/commands'
import { clipMenu, shortcutLabel } from './menus'
import { applyOrToast } from './TrackHeader'

clipMenu.register(
  'layer',
  ({ clip, ids, project }) => {
    const items: MenuEntry[] = []
    if (clip.type === 'audio') return items
    const onMain = mainTrack(project)?.id === clip.trackId
    items.push({
      label: 'Arrange',
      testId: 'clip-menu-arrange',
      submenu: [
        { label: 'Bring forward', shortcut: shortcutLabel('bringForward'), testId: 'clip-menu-bring-forward', onSelect: () => runCommand('bringForward') },
        { label: 'Bring to front', shortcut: shortcutLabel('bringToFront'), testId: 'clip-menu-bring-front', onSelect: () => runCommand('bringToFront') },
        { label: 'Send backward', shortcut: shortcutLabel('sendBackward'), testId: 'clip-menu-send-backward', disabled: onMain, onSelect: () => runCommand('sendBackward') },
        { label: 'Send to back', shortcut: shortcutLabel('sendToBack'), testId: 'clip-menu-send-back', disabled: onMain, onSelect: () => runCommand('sendToBack') }
      ]
    })
    if (ids.length === 1 && onMain) items.push({ label: 'Move to overlay track', testId: 'clip-menu-to-overlay', onSelect: () => runCommand('toggleMainTrack') })
    else if (ids.length === 1 && canMoveToMain(project, clip.id)) items.push({ label: 'Move to main track', testId: 'clip-menu-to-main', onSelect: () => runCommand('toggleMainTrack') })
    return items
  },
  33
)

clipMenu.register(
  'reset',
  ({ clip, ids, project }) => {
    const items: MenuEntry[] = []
    const any = ids.some((id) => project.clips[id] && resettableGroups(project.clips[id]).length)
    items.push({ label: 'Reset all properties', testId: 'clip-menu-reset-all', disabled: !any, onSelect: () => runCommand('resetAllProperties') })
    if (clip.markers?.length)
      items.push({
        label: clip.markers.length === 1 ? 'Remove clip marker' : `Remove ${clip.markers.length} clip markers`,
        testId: 'clip-menu-clear-markers',
        onSelect: () => applyOrToast('Remove clip markers', (p) => void clearClipMarkers(p, ids))
      })
    return items
  },
  37
)
