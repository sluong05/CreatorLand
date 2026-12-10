/**
 * Clip menu entries added in stream 2C (registered into the shared clip menu):
 * Link / Unlink audio (KB-044) and the quick actions (mirror, rotate 90°).
 */
import { linkAction } from '@core/timeline/editTools'
import { clipMenu, shortcutLabel } from './menus'
import { runCommand } from '../../app/commands'
import { cropMenuEntries, mirrorSelection, rotateSelection } from './TimelineToolbarExtras'

clipMenu.register(
  'link',
  ({ ids, project, clip }) => {
    const items = []
    const a = linkAction(project, ids)
    if (a)
      items.push({
        label: a.kind === 'unlink' ? 'Unlink audio' : 'Link audio',
        shortcut: shortcutLabel('toggleLink'),
        testId: a.kind === 'unlink' ? 'clip-menu-unlink' : 'clip-menu-link',
        onSelect: () => runCommand('toggleLink')
      })
    if ('visual' in clip && clip.type !== 'adjustment')
      items.push(
        { label: 'Mirror', testId: 'clip-menu-mirror', onSelect: mirrorSelection },
        { label: 'Rotate 90°', testId: 'clip-menu-rotate', onSelect: () => rotateSelection(90) }
      )
    return items
  },
  32
)

// Crop (KB-043): the toolbar's crop choices, for the clicked video / photo clips.
clipMenu.register(
  'crop',
  ({ ids, project }) => {
    const visual = ids.filter((id) => project.clips[id]?.type === 'video' || project.clips[id]?.type === 'image')
    if (!visual.length) return []
    return [{ label: 'Crop', testId: 'clip-menu-crop', submenu: cropMenuEntries(visual, 'clip-menu-crop') }]
  },
  33
)
