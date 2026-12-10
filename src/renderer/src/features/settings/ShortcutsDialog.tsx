/**
 * Keyboard shortcut editor. Opened from Settings (⌘,), the toolbar settings
 * button, or ⌘/. Click a binding to record a new combo; conflicts and combos
 * the native menu owns are refused with an explanation. Changes apply live and
 * persist in localStorage.
 */
import { Keyboard, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_SHORTCUTS,
  bindingProblem,
  comboFromEvent,
  formatCombo,
  getShortcuts,
  setShortcuts,
  subscribeShortcuts,
  type CommandId,
  type ShortcutMap
} from '../../platform/shortcuts'
import { SHORTCUTS_DIALOG_EVENT, commandLabels } from '../../app/commands'

const GROUPS: { title: string; cmds: CommandId[] }[] = [
  { title: 'Playback & navigation', cmds: ['playPause', 'frameBack', 'frameForward', 'secondBack', 'secondForward', 'prevEdit', 'nextEdit', 'prevMarker', 'nextMarker', 'jumpStart', 'jumpEnd'] },
  { title: 'Editing', cmds: ['split', 'freezeFrame', 'insertAtPlayhead', 'delete', 'rippleDelete', 'duplicate', 'copy', 'cut', 'paste', 'selectAll', 'deselect', 'addMarker', 'undo', 'redo'] },
  { title: 'Timeline', cmds: ['zoomIn', 'zoomOut', 'zoomToFit', 'toggleRipple', 'toggleSnapping'] },
  { title: 'Project', cmds: ['import', 'save', 'export', 'shortcutsDialog'] },
  { title: 'Trim, range, shuttle & main track', cmds: ['deleteLeft', 'deleteRight', 'markIn', 'markOut', 'clearRange', 'playRange', 'shuttleReverse', 'shuttleStop', 'shuttleForward', 'toggleMagnet', 'toggleLinkage', 'renameClip', 'separateAudio'] },
  { title: 'Transitions', cmds: ['applyTransitionToAll'] }
]

export function ShortcutsDialog() {
  const [open, setOpen] = useState(false)
  const [map, setMap] = useState<ShortcutMap>(getShortcuts)
  const [recording, setRecording] = useState<CommandId | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')

  useEffect(() => {
    const show = () => {
      setMap(getShortcuts())
      setOpen(true)
    }
    window.addEventListener(SHORTCUTS_DIALOG_EVENT, show)
    const off = subscribeShortcuts(setMap)
    return () => {
      window.removeEventListener(SHORTCUTS_DIALOG_EVENT, show)
      off()
    }
  }, [])

  useEffect(() => {
    if (!open) return
    // Capture phase so recording (and Escape) never reach the global shortcut handler.
    const onKey = (e: KeyboardEvent) => {
      if (recording) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          setRecording(null)
          return
        }
        const combo = comboFromEvent(e)
        if (!combo) return
        const problem = bindingProblem(map, recording, combo)
        if (problem) {
          setError(
            problem.reason === 'menu'
              ? `${formatCombo(combo)} belongs to “${(commandLabels as Record<string, string>)[problem.owner] ?? problem.owner}” in the app menu.`
              : `${formatCombo(combo)} is already used by “${commandLabels[problem.owner]}”. Remove it there first.`
          )
          return
        }
        setShortcuts({ ...map, [recording]: [combo] })
        setError(null)
        setRecording(null)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, recording, map])

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return GROUPS.map((g) => ({ ...g, cmds: g.cmds.filter((c) => !q || commandLabels[c].toLowerCase().includes(q)) })).filter((g) => g.cmds.length)
  }, [filter])

  if (!open) return null
  const changed = (c: CommandId) => JSON.stringify(map[c]) !== JSON.stringify(DEFAULT_SHORTCUTS[c])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="modal shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header className="modal__header">
          <Keyboard size={16} />
          <h2>Keyboard shortcuts</h2>
          <input className="shortcuts__filter" placeholder="Search commands" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button type="button" className="btn" onClick={() => setShortcuts({ ...DEFAULT_SHORTCUTS })} data-tooltip="Restore every default shortcut">
            <RotateCcw size={13} /> Reset all
          </button>
          <button type="button" className="icon-btn" aria-label="Close" onClick={() => setOpen(false)}>
            <X size={16} />
          </button>
        </header>
        {error && <div className="shortcuts__error" role="alert">{error}</div>}
        <div className="modal__body">
          {groups.map((g) => (
            <section key={g.title} className="shortcuts__group">
              <h3>{g.title}</h3>
              {g.cmds.map((cmd) => (
                <div key={cmd} className="shortcuts__row" data-command={cmd}>
                  <span className="shortcuts__label">{commandLabels[cmd]}</span>
                  <button
                    type="button"
                    className={`shortcuts__combo${recording === cmd ? ' is-recording' : ''}`}
                    onClick={() => {
                      setError(null)
                      setRecording(recording === cmd ? null : cmd)
                    }}
                  >
                    {recording === cmd ? 'Press keys… (Esc cancels)' : map[cmd].length ? map[cmd].map((c) => formatCombo(c)).join('  or  ') : 'Unassigned'}
                  </button>
                  <span className="shortcuts__actions">
                    {map[cmd].length > 0 && (
                      <button type="button" className="icon-btn" aria-label={`Clear ${commandLabels[cmd]}`} data-tooltip="Remove shortcut" onClick={() => setShortcuts({ ...map, [cmd]: [] })}>
                        <X size={12} />
                      </button>
                    )}
                    {changed(cmd) && (
                      <button type="button" className="icon-btn" aria-label={`Reset ${commandLabels[cmd]}`} data-tooltip="Restore default" onClick={() => setShortcuts({ ...map, [cmd]: [...DEFAULT_SHORTCUTS[cmd]] })}>
                        <RotateCcw size={12} />
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <footer className="modal__footer">Shortcuts never fire while you type in a text field. Combos used by the app menu (⌘Z, ⌘C, ⌘V, ⌘S, ⌘N, ⌘O and others) can't be reassigned.</footer>
      </div>
    </div>
  )
}
