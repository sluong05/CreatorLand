/**
 * Preview canvas right-click menu (sections registry, see ui/menuRegistry.ts):
 * clipboard and delete for the selected layers, reset transform, and
 * Fit / Fill for pictures. Every item is one undo step.
 */
import type { Clip, Id, Project, VisualClip } from '@core/model/types'
import { createMenuRegistry } from '../../ui/menuRegistry'
import { editorStore } from '../../state/editor'
import { runCommand } from '../../app/commands'
import { shortcutLabel } from '../timeline/menus'
import { applyOrToast } from '../timeline/TrackHeader'

export interface CanvasMenuContext {
  /** The layer under the pointer (now selected), or null for empty canvas. */
  clipId: Id | null
  ids: Id[]
  project: Project
}

export const canvasMenu = createMenuRegistry<CanvasMenuContext>()

const TRANSFORM_KEYS = /^visual\.transform\./

/**
 * Put a visual clip back to its default placement: centred, unrotated,
 * unflipped, transform keyframes removed. Pictures (video/photo) also go back
 * to 100% scale; titles and shapes keep their size.
 */
export function resetTransform(c: Clip): void {
  if (c.type === 'audio' || c.type === 'adjustment') return
  const t = c.visual.transform
  t.x = 0.5
  t.y = 0.5
  t.rotation = 0
  t.flipH = false
  t.flipV = false
  if (c.type === 'video' || c.type === 'image') {
    t.scaleX = 1
    t.scaleY = 1
  }
  for (const k of Object.keys(c.keyframes)) if (TRANSFORM_KEYS.test(k)) delete c.keyframes[k]
}

const visualIds = (p: Project, ids: Id[]) => ids.filter((id) => p.clips[id] && p.clips[id].type !== 'audio' && p.clips[id].type !== 'adjustment')
const pictureIds = (p: Project, ids: Id[]) => ids.filter((id) => p.clips[id]?.type === 'video' || p.clips[id]?.type === 'image')

canvasMenu.register(
  'clipboard',
  ({ ids }) => [
    { label: 'Cut', shortcut: shortcutLabel('cut'), disabled: !ids.length, testId: 'canvas-menu-cut', onSelect: () => runCommand('cut') },
    { label: 'Copy', shortcut: shortcutLabel('copy'), disabled: !ids.length, testId: 'canvas-menu-copy', onSelect: () => runCommand('copy') },
    { label: 'Paste', shortcut: shortcutLabel('paste'), disabled: !editorStore.getState().clipboard.length, testId: 'canvas-menu-paste', onSelect: () => runCommand('paste') }
  ],
  10
)

canvasMenu.register(
  'transform',
  ({ ids, project }) => {
    const vis = visualIds(project, ids)
    const pics = pictureIds(project, ids)
    if (!vis.length) return []
    const setFit = (fit: VisualClip['visual']['fit'], label: string) => () =>
      applyOrToast(label, (p) => {
        for (const id of pics) {
          const c = p.clips[id]
          if (c && (c.type === 'video' || c.type === 'image')) {
            c.visual.fit = fit
            c.visual.transform.scaleX = 1
            c.visual.transform.scaleY = 1
            for (const k of Object.keys(c.keyframes)) if (/^visual\.transform\.scale/.test(k)) delete c.keyframes[k]
          }
        }
      })
    return [
      { label: 'Reset transform', testId: 'canvas-menu-reset', onSelect: () => applyOrToast('Reset transform', (p) => vis.forEach((id) => p.clips[id] && resetTransform(p.clips[id]))) },
      ...(pics.length
        ? [
            { label: 'Fit to canvas', testId: 'canvas-menu-fit', onSelect: setFit('fit', 'Fit to canvas') },
            { label: 'Fill canvas', testId: 'canvas-menu-fill', onSelect: setFit('fill', 'Fill canvas') }
          ]
        : [])
    ]
  },
  20
)

canvasMenu.register(
  'delete',
  ({ ids }) => [{ label: 'Delete', shortcut: shortcutLabel('delete'), danger: true, disabled: !ids.length, testId: 'canvas-menu-delete', onSelect: () => runCommand('delete') }],
  90
)
