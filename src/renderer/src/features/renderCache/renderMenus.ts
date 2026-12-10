/** Render preview entries in the clip and ruler menus (PF-006, KB-047 Pre-process). */
import { clipMenu, rulerMenu, shortcutLabel } from '../timeline/menus'
import { runCommand } from '../../app/commands'
import { renderClips } from './renderCommands'
import { renderHeavy, renderRange, useRenderCache } from './renderCacheStore'

clipMenu.register(
  'render',
  ({ clip, ids, project }) => {
    const compound = clip.type === 'compound'
    return [
      {
        label: compound ? 'Pre-process (render for smooth playback)' : 'Render preview of selection',
        testId: compound ? 'clip-menu-preprocess' : 'clip-menu-render',
        onSelect: () => void renderClips(ids, compound ? `Pre-processing ${ids.filter((id) => project.clips[id]?.type === 'compound').length > 1 ? 'compound clips' : 'compound clip'}` : undefined)
      }
    ]
  },
  36
)

rulerMenu.register(
  'render',
  ({ project }) => {
    const job = useRenderCache.getState().job
    return [
      project.range
        ? { label: 'Render preview of In/Out range', shortcut: shortcutLabel('renderPreview'), testId: 'ruler-menu-render-range', onSelect: () => void renderRange(project.range!.in, project.range!.out) }
        : { label: 'Render heavy sections', shortcut: shortcutLabel('renderPreview'), testId: 'ruler-menu-render-heavy', onSelect: () => void renderHeavy() },
      ...(job ? [{ label: 'Cancel rendering', testId: 'ruler-menu-render-cancel', onSelect: () => runCommand('cancelRender') }] : [])
    ]
  },
  30
)
