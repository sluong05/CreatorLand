/**
 * Editor commands: the single place that turns a user intent (shortcut, menu,
 * toolbar button) into store calls. Shortcuts and the native menu both route
 * through `runCommand`.
 */
import { addMarker } from '@core/timeline/operations'
import { projectDuration } from '@core/model/queries'
import { stepFrames } from '@core/model/time'
import type { MenuCommand } from '@shared/ipc'
import { editorStore } from '../state/editor'
import { toast } from '../state/ui'
import { api } from '../platform/api'
import { isEditableTarget, type CommandId } from '../platform/shortcuts'
import { importMediaFromDialog } from '../features/library/importMedia'
import { useExport } from '../features/export/exportStore'
import { deleteSelectedKeyframes } from '../features/keyframes/keyframeState'
import { goHome, newProject, openProject, packageProject, saveAsTemplate, saveProject, saveProjectAs, useSession } from '../state/session'

const s = () => editorStore.getState()

function report(r: { ok: boolean; error?: string }): void {
  if (!r.ok && r.error) toast(r.error, 'error')
}

export const commandLabels: Record<CommandId, string> = {
  undo: 'Undo',
  redo: 'Redo',
  save: 'Save project',
  copy: 'Copy',
  paste: 'Paste',
  cut: 'Cut',
  duplicate: 'Duplicate',
  split: 'Split at playhead',
  delete: 'Delete',
  rippleDelete: 'Ripple delete',
  selectAll: 'Select all',
  export: 'Export',
  playPause: 'Play / pause',
  frameBack: 'Previous frame',
  frameForward: 'Next frame',
  jumpStart: 'Go to start',
  jumpEnd: 'Go to end',
  addMarker: 'Add marker',
  zoomIn: 'Zoom in timeline',
  zoomOut: 'Zoom out timeline',
  import: 'Import media'
}

/** Commands not built yet in this phase; they report clearly instead of silently doing nothing. */
const NOT_YET: Partial<Record<CommandId, string>> = {
}

export function runCommand(cmd: CommandId): void {
  const st = s()
  const fps = st.project.settings.fps
  // On the home screen there is no open editor to act on.
  if (useSession.getState().view !== 'editor') return
  if (NOT_YET[cmd]) {
    toast(NOT_YET[cmd]!, 'info')
    return
  }
  switch (cmd) {
    case 'save':
      return void saveProject()
    case 'undo': {
      const label = st.undo()
      if (label) toast(`Undo ${label}`)
      return
    }
    case 'redo': {
      const label = st.redo()
      if (label) toast(`Redo ${label}`)
      return
    }
    case 'copy': {
      const n = st.copySelection()
      if (n) toast(`Copied ${n} clip${n > 1 ? 's' : ''}`)
      return
    }
    case 'cut': {
      if (st.copySelection()) report(st.deleteSelection())
      return
    }
    case 'paste':
      return report(st.paste())
    case 'duplicate':
      return report(st.duplicateSelection())
    case 'split': {
      const r = st.splitAtPlayhead()
      if (r.ok && r.value.length === 0) toast('Nothing under the playhead to split')
      return report(r)
    }
    case 'delete':
      if (deleteSelectedKeyframes()) return
      if (st.selection.clipIds.length) report(st.deleteSelection(false))
      return
    case 'rippleDelete':
      if (st.selection.clipIds.length) report(st.deleteSelection(true))
      return
    case 'selectAll':
      return st.selectAll()
    case 'playPause':
      if (!st.playing && st.playhead >= projectDuration(st.project)) st.setPlayhead(0)
      return st.setPlaying(!st.playing)
    case 'frameBack':
      st.setPlaying(false)
      return st.setPlayhead(stepFrames(st.playhead, -1, fps))
    case 'frameForward':
      st.setPlaying(false)
      return st.setPlayhead(stepFrames(st.playhead, 1, fps))
    case 'jumpStart':
      return st.setPlayhead(0)
    case 'jumpEnd':
      return st.setPlayhead(projectDuration(st.project))
    case 'addMarker':
      return report(st.apply('Add marker', (p) => void addMarker(p, st.playhead)))
    case 'zoomIn':
      return st.setZoom(st.pxPerSecond * 1.25)
    case 'zoomOut':
      return st.setZoom(st.pxPerSecond / 1.25)
    case 'import':
      return void importMediaFromDialog()
    case 'export':
      return useExport.getState().show('settings')
  }
}

/** Native menu items arrive here. Edit commands go to a focused text field first. */
export function runMenuCommand(cmd: MenuCommand): void {
  const editing = isEditableTarget(document.activeElement)
  if (editing && (cmd === 'undo' || cmd === 'redo' || cmd === 'cut' || cmd === 'copy' || cmd === 'paste' || cmd === 'selectAll')) {
    void api.app.nativeEdit(cmd)
    return
  }
  switch (cmd) {
    case 'newProject':
      return void newProject()
    case 'openProject':
      return void openProject()
    case 'home':
      return void goHome()
    case 'saveAs':
      if (useSession.getState().view === 'editor') void saveProjectAs()
      return
    case 'saveTemplate':
      if (useSession.getState().view === 'editor') void saveAsTemplate()
      return
    case 'packageProject':
      if (useSession.getState().view === 'editor') void packageProject()
      return
    case 'settings':
      toast('Settings are coming in a later phase.', 'info')
      return
    default:
      runCommand(cmd as CommandId)
  }
}
