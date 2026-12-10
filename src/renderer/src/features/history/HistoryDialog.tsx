/**
 * PM-014 undo history: every edit's label, newest first, plus what can be
 * redone. Click an edit to undo back to before it; click a greyed entry to
 * redo up to it. Opened from the toolbar (clock button) or ⌥⌘Z.
 */
import { History, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { HISTORY_PANEL_EVENT } from '../../app/events3a'
import { redoSteps, undoSteps } from './historyJump'

export function HistoryDialog() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = () => setOpen((o) => !o)
    window.addEventListener(HISTORY_PANEL_EVENT, show)
    return () => window.removeEventListener(HISTORY_PANEL_EVENT, show)
  }, [])
  if (!open) return null
  return <HistoryBody onClose={() => setOpen(false)} />
}

function HistoryBody({ onClose }: { onClose(): void }) {
  const past = useEditor((s) => s.history.past)
  const future = useEditor((s) => s.history.future)
  const applied = [...past].reverse()
  const jump = (kind: 'undo' | 'redo', n: number) => {
    const st = editorStore.getState()
    st.setPlaying(false)
    const done = kind === 'undo' ? undoSteps(st, n) : redoSteps(st, n)
    if (done) toast(`${kind === 'undo' ? 'Undid' : 'Redid'} ${done} step${done === 1 ? '' : 's'}`)
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal history-dialog" role="dialog" aria-label="Undo history" data-testid="history-dialog" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <header className="modal__header">
          <History size={15} />
          <h2>Undo history</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} autoFocus>
            <X size={15} />
          </button>
        </header>
        <div className="modal__body">
          {!past.length && !future.length ? (
            <p className="cl-hint">No edits yet. Every change you make is listed here, newest first.</p>
          ) : (
            <ol className="history-list">
              {[...future].reverse().map((e, i) => {
                const n = future.length - i
                return (
                  <li key={`f${n}`}>
                    <button type="button" className="history-list__row is-undone" data-testid="history-redo" onClick={() => jump('redo', n)} title={`Redo ${n} step${n === 1 ? '' : 's'}`}>
                      {e.label}
                    </button>
                  </li>
                )
              })}
              <li className="history-list__now" aria-hidden>
                Now
              </li>
              {applied.map((e, i) => (
                <li key={`p${i}`}>
                  <button type="button" className="history-list__row" data-testid="history-undo" onClick={() => jump('undo', i + 1)} title={`Undo ${i + 1} step${i ? 's' : ''}`}>
                    {e.label}
                  </button>
                </li>
              ))}
            </ol>
          )}
          <p className="cl-hint">Click an edit to undo it and everything after it. Greyed entries above “Now” can be redone.</p>
        </div>
      </div>
    </div>
  )
}
