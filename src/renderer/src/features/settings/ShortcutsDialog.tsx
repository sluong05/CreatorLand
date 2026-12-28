/**
 * Keyboard shortcut editor: the Shortcuts page of Settings (⌘, then
 * Shortcuts, or ⌘/ straight to it). Click a binding to record a new combo;
 * conflicts and combos the native menu owns are refused with an explanation.
 * Changes apply live and persist in localStorage.
 */
import { Keyboard, Plus, RotateCcw, X } from 'lucide-react'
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
import { commandLabels } from '../../app/commands'
import { KEYMAP_PRESETS, matchingPreset, presetById } from '../../platform/keymapPresets'
import { assignCombo } from '../../platform/shortcutAssign'

const GROUPS: { title: string; cmds: CommandId[] }[] = [
  { title: 'Playback & navigation', cmds: ['playPause', 'frameBack', 'frameForward', 'secondBack', 'secondForward', 'prevEdit', 'nextEdit', 'prevMarker', 'nextMarker', 'jumpStart', 'jumpEnd'] },
  { title: 'Editing', cmds: ['split', 'freezeFrame', 'insertAtPlayhead', 'delete', 'rippleDelete', 'duplicate', 'copy', 'cut', 'paste', 'selectAll', 'deselect', 'addMarker', 'undo', 'redo'] },
  { title: 'Timeline', cmds: ['zoomIn', 'zoomOut', 'zoomToFit', 'toggleRipple', 'toggleSnapping'] },
  { title: 'Project', cmds: ['import', 'save', 'export', 'shortcutsDialog', 'importFolder', 'editCover', 'projectVersions', 'uiZoomIn', 'uiZoomOut', 'uiZoomReset'] },
  { title: 'Trim, range, shuttle & main track', cmds: ['deleteLeft', 'deleteRight', 'markIn', 'markOut', 'clearRange', 'playRange', 'toggleLoop', 'shuttleReverse', 'shuttleStop', 'shuttleForward', 'toggleMagnet', 'toggleLinkage', 'renameClip', 'separateAudio'] },
  { title: 'Transitions', cmds: ['applyTransitionToAll'] },
  { title: 'Clip tools', cmds: ['copyAttributes', 'pasteAttributes', 'reverseClip', 'autoAdjust', 'removeSilences', 'splitScenes', 'createCompound', 'breakApartCompound', 'openCompound', 'closeCompound'] },
  { title: 'Window & player', cmds: ['toggleLibraryPanel', 'togglePropertiesPanel', 'toggleTimelinePanel', 'resetLayout', 'goToTime', 'toggleSafeZones'] },
  {
    title: 'Tools, selection & keyframes',
    cmds: ['toolSelect', 'toolBlade', 'toggleSkimming', 'selectLeft', 'selectRight', 'splitAll', 'nudgeLeft', 'nudgeRight', 'nudgeLeftMore', 'nudgeRightMore', 'group', 'ungroup', 'toggleEnabled', 'toggleLink', 'toggleDropMode', 'toggleKeyframe', 'prevKeyframe', 'nextKeyframe', 'fullscreenPreview']
  },
  { title: 'Captions', cmds: ['quickCaptions'] },
  { title: 'Audio', cmds: ['addBeat', 'snapCutsToBeats', 'toggleAudioScrub', 'recordVoiceover'] },
  { title: 'Player', cmds: ['toggleScopes', 'toggleCompare', 'previewZoomIn', 'previewZoomOut', 'previewZoomFit', 'toggleRulers', 'toggleGuides', 'toggleFpsMeter', 'snapshotFrame'] },
  {
    title: 'Layers, volume & panels',
    cmds: ['bringForward', 'bringToFront', 'sendBackward', 'sendToBack', 'toggleMainTrack', 'resetAllProperties', 'volumeUp', 'volumeDown', 'volumeUpMore', 'volumeDownMore', 'showSpeed', 'showCurveSpeed', 'addMarkerNextColor', 'historyPanel', 'gettingStarted']
  },
  { title: 'Accessibility', cmds: ['focusNextPanel', 'focusPrevPanel'] }
]

/**
 * The shortcut editor, shown as the Shortcuts page of Settings. While a row
 * is recording, keys go to it (capture phase) and never reach the app.
 * `onClose` runs on Escape when nothing is recording.
 */
export function ShortcutsEditor({ onClose }: { onClose(): void }) {
  const [map, setMap] = useState<ShortcutMap>(getShortcuts)
  const [recording, setRecordingCmd] = useState<CommandId | null>(null)
  // "+" records an extra combo; clicking the binding replaces them (KB-002).
  const [adding, setAdding] = useState(false)
  const setRecording = (c: CommandId | null, add = false) => {
    setRecordingCmd(c)
    setAdding(add)
  }
  const [error, setError] = useState<string | null>(null)
  /** A taken combo waiting for "Reassign". */
  const [pending, setPending] = useState<{ cmd: CommandId; combo: string; owner: CommandId; add: boolean } | null>(null)
  const [filter, setFilter] = useState('')

  useEffect(() => subscribeShortcuts(setMap), [])

  useEffect(() => {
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
          if (problem.reason === 'taken') {
            setPending({ cmd: recording, combo, owner: problem.owner, add: adding })
            // Keep recording: press another combo, or click Reassign.
            setError(`${formatCombo(combo)} is already used by “${commandLabels[problem.owner]}”.`)
            return
          }
          setPending(null)
          setError(`${formatCombo(combo)} belongs to “${(commandLabels as Record<string, string>)[problem.owner] ?? problem.owner}” in the app menu.`)
          return
        }
        setShortcuts(assignCombo(map, recording, combo, adding ? 'add' : 'replace'))
        setError(null)
        setPending(null)
        setRecording(null)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, adding, map, onClose])

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return GROUPS.map((g) => ({ ...g, cmds: g.cmds.filter((c) => !q || commandLabels[c].toLowerCase().includes(q)) })).filter((g) => g.cmds.length)
  }, [filter])

  const changed = (c: CommandId) => JSON.stringify(map[c]) !== JSON.stringify(DEFAULT_SHORTCUTS[c])

  return (
    <div className="shortcuts" data-testid="settings-shortcuts">
      <div className="shortcuts__bar">
        <Keyboard size={15} />
        <input className="shortcuts__filter" placeholder="Search commands" aria-label="Search commands" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select
          className="shortcuts__preset"
          aria-label="Keymap preset"
          data-testid="keymap-preset"
          data-tooltip={matchingPreset(map)?.description ?? 'Your own keys. Pick a preset to start over from it'}
          value={matchingPreset(map)?.id ?? 'custom'}
          onChange={(e) => {
            const preset = presetById(e.target.value)
            if (!preset) return
            setError(null)
            setRecording(null)
            setShortcuts({ ...preset.map })
          }}
        >
          {KEYMAP_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {!matchingPreset(map) && <option value="custom">Custom</option>}
        </select>
        <button type="button" className="btn" onClick={() => setShortcuts({ ...DEFAULT_SHORTCUTS })} data-tooltip="Restore every default shortcut">
          <RotateCcw size={13} /> Reset all
        </button>
      </div>
      {error && (
        <div className="shortcuts__error" role="alert" data-testid="shortcut-error">
          {error}
          {pending && (
            <>
              {' '}
              <button
                type="button"
                className="btn btn--small"
                data-testid="shortcut-reassign"
                onClick={() => {
                  setShortcuts(assignCombo(map, pending.cmd, pending.combo, pending.add ? 'add' : 'replace', pending.owner))
                  setPending(null)
                  setError(null)
                  setRecording(null)
                }}
              >
                Reassign to “{commandLabels[pending.cmd]}”
              </button>{' '}
              <button type="button" className="btn btn--small" onClick={() => (setPending(null), setError(null), setRecording(null))}>
                Keep it there
              </button>
            </>
          )}
        </div>
      )}
      <div className="shortcuts__list">
        {groups.map((g) => (
          <section key={g.title} className="shortcuts__group">
            <h3>{g.title}</h3>
            {g.cmds.map((cmd) => (
              <div key={cmd} className="shortcuts__row" data-command={cmd}>
                <span className="shortcuts__label">{commandLabels[cmd]}</span>
                <button
                  type="button"
                  className={`shortcuts__combo${recording === cmd ? ' is-recording' : ''}`}
                  data-testid={`shortcut-${cmd}`}
                  onClick={() => {
                    setError(null)
                    setPending(null)
                    setRecording(recording === cmd ? null : cmd)
                  }}
                >
                  {recording === cmd ? (adding ? 'Press an extra combo… (Esc cancels)' : 'Press keys… (Esc cancels)') : map[cmd].length ? map[cmd].map((c) => formatCombo(c)).join('  or  ') : 'Unassigned'}
                </button>
                <span className="shortcuts__actions">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Add another shortcut for ${commandLabels[cmd]}`}
                    data-tooltip="Add another shortcut"
                    data-testid={`shortcut-add-${cmd}`}
                    onClick={() => {
                      setError(null)
                      setPending(null)
                      setRecording(cmd, true)
                    }}
                  >
                    <Plus size={12} />
                  </button>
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
      <p className="shortcuts__note">Shortcuts never fire while you type in a text field. Combos used by the app menu (⌘Z, ⌘C, ⌘V, ⌘S, ⌘N, ⌘O and others) can&apos;t be reassigned.</p>
    </div>
  )
}
