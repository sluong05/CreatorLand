import { Download, History, Home, Redo2, Save, Settings, Undo2 } from 'lucide-react'
import { LayoutToggles } from './LayoutToggles'
import { useState } from 'react'
import { isDirty } from '@core/store/editorStore'
import { editorStore, useEditor } from '../../state/editor'
import { runCommand, runMenuCommand } from '../../app/commands'
import { IconButton } from '../../ui/IconButton'
import { formatCombo } from '../../platform/shortcuts'
import { ExportChip } from '../export/ExportChip'
import { goHome, useSession } from '../../state/session'

export function Toolbar() {
  const name = useEditor((s) => s.project.name)
  const dirty = useEditor(isDirty)
  const canUndo = useEditor((s) => s.history.past.length > 0)
  const canRedo = useEditor((s) => s.history.future.length > 0)
  const undoLabel = useEditor((s) => s.history.past.at(-1)?.label)
  const redoLabel = useEditor((s) => s.history.future[0]?.label)
  const [editing, setEditing] = useState(false)
  const saving = useSession((s) => s.saving)
  const saved = useEditor((s) => s.projectPath !== null)

  const rename = (value: string) => {
    const v = value.trim()
    setEditing(false)
    if (v && v !== name) editorStore.getState().apply('Rename project', (p) => void (p.name = v))
  }

  return (
    <header className="toolbar">
      <div className="toolbar__left">
        <IconButton icon={<Home size={16} />} label="All projects" shortcut={formatCombo('Mod+Shift+H')} onClick={() => void goHome()} />
        <div className="brand" aria-label="CreatorLand">
          <span className="brand__mark" />
          <span className="brand__name">
            Creator<span className="brand__accent">Land</span>
          </span>
        </div>
      </div>
      <div className="toolbar__center">
        {editing ? (
          <input
            className="project-name-input"
            autoFocus
            defaultValue={name}
            onBlur={(e) => rename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') setEditing(false)
            }}
          />
        ) : (
          <button type="button" className="project-name" onDoubleClick={() => setEditing(true)} data-tooltip="Double-click to rename">
            {name}
            {dirty && <span className="project-name__dirty" aria-label="Unsaved changes" />}
          </button>
        )}
      </div>
      <div className="toolbar__right">
        <IconButton icon={<Undo2 size={16} />} label={undoLabel ? `Undo ${undoLabel}` : 'Undo'} shortcut={formatCombo('Mod+Z')} onClick={() => runCommand('undo')} disabled={!canUndo} />
        <IconButton icon={<Redo2 size={16} />} label={redoLabel ? `Redo ${redoLabel}` : 'Redo'} shortcut={formatCombo('Mod+Shift+Z')} onClick={() => runCommand('redo')} disabled={!canRedo} />
        <IconButton icon={<History size={15} />} label="Undo history" shortcut={formatCombo('Mod+Alt+Z')} onClick={() => runCommand('historyPanel')} disabled={!canUndo && !canRedo} />
        <span className="toolbar__divider" />
        <IconButton icon={<Save size={16} />} label={saving ? 'Saving…' : dirty ? 'Save project' : saved ? 'All changes saved' : 'Save project'} shortcut={formatCombo('Mod+S')} onClick={() => runCommand('save')} disabled={saving} />
        <LayoutToggles />
        <IconButton icon={<Settings size={16} />} label="Settings" shortcut={formatCombo('Mod+,')} onClick={() => runMenuCommand('settings')} />
        <ExportChip />
        <IconButton icon={<Download size={15} />} label="Export" shortcut={formatCombo('Mod+E')} variant="primary" onClick={() => runCommand('export')}>
          <span>Export</span>
        </IconButton>
      </div>
    </header>
  )
}
