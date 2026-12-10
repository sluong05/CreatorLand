/**
 * Timeline toolbar additions (stream 2C):
 *  - tools: Select (A) and Blade (B), skimming (S), insert/overwrite drop mode;
 *  - quick actions on the selected clips (TL-024): mirror, rotate 90°
 *    (VE-014), crop with ratio presets (VE-011), reverse.
 * Each quick action is one undo step.
 */
import { BetweenHorizontalStart, Crop, FlipHorizontal2, MousePointer2, Replace, Rewind, RotateCw, ScanLine, Slice } from 'lucide-react'
import { CROP_RATIOS, mirrorClips, rotateClips } from '@core/composition/quickActions'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { runCommand } from '../../app/commands'
import { IconButton } from '../../ui/IconButton'
import { openContextMenu, type MenuEntry } from '../../ui/ContextMenu'
import { formatCombo, getShortcuts, type CommandId } from '../../platform/shortcuts'
import { useCropMode } from '../preview/CanvasOverlay'
import { applyCropRatio, useCropRatio } from '../preview/cropRatio'
import { useEditModes } from './editModes'

const sc = (cmd: CommandId) => {
  const c = getShortcuts()[cmd][0]
  return c ? formatCombo(c) : undefined
}

function selected(): string[] {
  const st = editorStore.getState()
  return st.selection.clipIds.filter((id) => st.project.clips[id])
}

function run(label: string, fn: Parameters<ReturnType<typeof editorStore.getState>['apply']>[1]): boolean {
  const r = editorStore.getState().apply(label, fn)
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

export function mirrorSelection(): void {
  const ids = selected()
  if (!ids.length) return toast('Select a clip to mirror')
  run('Mirror', (p) => void mirrorClips(p, ids))
}

export function rotateSelection(deg = 90): void {
  const ids = selected()
  if (!ids.length) return toast('Select a clip to rotate')
  run(`Rotate ${deg}°`, (p) => rotateClips(p, ids, deg))
}

/** Crop entries for video / photo clips `visual`: free crop on the canvas, or a ratio preset (toolbar button and clip menu). */
export function cropMenuEntries(visual: string[], testPrefix = 'crop-menu'): MenuEntry[] {
  return [
    {
      label: 'Free crop on canvas…',
      testId: `${testPrefix}-free`,
      disabled: visual.length !== 1,
      onSelect: () => {
        useCropRatio.getState().set(null, null)
        useCropMode.getState().set(visual[0])
      }
    },
    'separator',
    ...CROP_RATIOS.map((ratio) => ({
      label: ratio.label,
      testId: `${testPrefix}-${ratio.label.split(' ')[0].replace(/[^0-9a-z.]/gi, '-')}`,
      onSelect: () => {
        // A ratio on one clip opens canvas crop with that ratio locked; Original just removes the crop.
        if (applyCropRatio(visual, ratio.aspect) && visual.length === 1 && ratio.aspect !== null) useCropMode.getState().set(visual[0])
      }
    }))
  ]
}

/** Crop menu under the toolbar button: free crop on the canvas, or a ratio preset. */
function openCropMenu(anchor: HTMLElement): void {
  const ids = selected()
  const st = editorStore.getState()
  const visual = ids.filter((id) => ['video', 'image'].includes(st.project.clips[id]?.type))
  if (!visual.length) return toast('Select a video or photo clip to crop')
  const r = anchor.getBoundingClientRect()
  const at = { clientX: r.left, clientY: r.bottom + 2, preventDefault() {}, stopPropagation() {} } as unknown as MouseEvent
  openContextMenu(at, cropMenuEntries(visual))
}

export function TimelineToolbarExtras() {
  const tool = useEditModes((s) => s.tool)
  const skimming = useEditModes((s) => s.skimming)
  const dropMode = useEditModes((s) => s.dropMode)
  const hasSelection = useEditor((s) => s.selection.clipIds.length > 0)
  return (
    <>
      <span className="toolbar__divider" />
      <IconButton icon={<MousePointer2 size={15} />} label="Select tool: move and trim clips" shortcut={sc('toolSelect')} active={tool === 'select'} className="timeline__tool-select" onClick={() => runCommand('toolSelect')} />
      <IconButton icon={<Slice size={15} />} label="Blade tool: click a clip to cut it there (⇧ cuts every track)" shortcut={sc('toolBlade')} active={tool === 'blade'} className="timeline__tool-blade" onClick={() => runCommand('toolBlade')} />
      <IconButton
        icon={<ScanLine size={15} />}
        label={skimming ? 'Skimming on: the player shows the frame under the pointer' : 'Skimming off'}
        shortcut={sc('toggleSkimming')}
        active={skimming}
        className="timeline__skim"
        onClick={() => runCommand('toggleSkimming')}
      />
      <IconButton
        icon={dropMode === 'insert' ? <BetweenHorizontalStart size={15} /> : <Replace size={15} />}
        label={dropMode === 'insert' ? 'Main track drops insert: the rest moves right (hold ⇧ to overwrite, ⌥ onto a clip to replace it)' : 'Main track drops overwrite what is there (hold ⇧ to insert, ⌥ onto a clip to replace it)'}
        shortcut={sc('toggleDropMode')}
        active={dropMode === 'overwrite'}
        className="timeline__drop-mode"
        onClick={() => runCommand('toggleDropMode')}
      />
      <span className="toolbar__divider" />
      <IconButton icon={<FlipHorizontal2 size={15} />} label="Mirror the selected clip" className="timeline__mirror" disabled={!hasSelection} onClick={mirrorSelection} />
      <IconButton icon={<RotateCw size={15} />} label="Rotate 90° clockwise" className="timeline__rotate" disabled={!hasSelection} onClick={() => rotateSelection(90)} />
      <button type="button" className="icon-btn icon-btn--ghost timeline__crop" aria-label="Crop (pick a ratio)" data-tooltip="Crop: free on the canvas, or a ratio preset" disabled={!hasSelection} onClick={(e) => openCropMenu(e.currentTarget)}>
        <Crop size={15} />
      </button>
      <IconButton icon={<Rewind size={15} />} label="Reverse (play backwards)" shortcut={sc('reverseClip')} className="timeline__reverse" disabled={!hasSelection} onClick={() => runCommand('reverseClip')} />
    </>
  )
}
