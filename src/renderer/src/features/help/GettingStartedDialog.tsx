/**
 * UI-024 getting started: a short offline guide (Help › Getting Started, or
 * the command palette entry) and a one-time welcome card on the home screen
 * the first time CreatorLand opens (remembered in localStorage).
 */
import { BookOpen, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { GETTING_STARTED_EVENT } from '../../app/events3a'
import { SHORTCUTS_DIALOG_EVENT } from '../../app/commands'
import { formatCombo, getShortcuts, type CommandId } from '../../platform/shortcuts'
import { useSession } from '../../state/session'

const SEEN_KEY = 'creatorland.gettingStarted.seen.v1'

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return true
  }
}
function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* storage unavailable */
  }
}

const key = (cmd: CommandId) => {
  const c = getShortcuts()[cmd]?.[0]
  return c ? formatCombo(c) : '—'
}

const STEPS: { title: string; body: () => string }[] = [
  { title: 'Bring in media', body: () => `Drag files onto the window or use Import (${key('import')}). Everything stays on this Mac; nothing is uploaded.` },
  { title: 'Build the edit', body: () => `Drag clips to the timeline. The bottom video track is the main track. Split at the playhead with ${key('split')}, delete with ${key('delete')}, ripple delete with ${key('rippleDelete')}.` },
  { title: 'Play and navigate', body: () => `${key('playPause')} plays, ← / → step one frame, J / K / L shuttle, ${key('addMarker')} adds a marker.` },
  { title: 'Style it', body: () => 'Select a clip and use the Properties panel: transform, Adjust, colour, masks, animation, speed and audio. Text, stickers, effects and transitions are in the library tabs.' },
  { title: 'Undo anything', body: () => `Every edit can be undone (${key('undo')}), and the clock button next to Undo lists them all (${key('historyPanel')}).` },
  { title: 'Export', body: () => `Export (${key('export')}) makes MP4, MOV, WebM, GIF or still frames. The camera button under the player saves the current frame.` }
]

export function GettingStartedDialog() {
  const [open, setOpen] = useState(false)
  const view = useSession((s) => s.view)
  const [card, setCard] = useState(() => !seen())
  useEffect(() => {
    const show = () => {
      markSeen()
      setCard(false)
      setOpen(true)
    }
    window.addEventListener(GETTING_STARTED_EVENT, show)
    return () => window.removeEventListener(GETTING_STARTED_EVENT, show)
  }, [])
  // The welcome card is shown once: leaving the home screen counts as seen.
  useEffect(() => {
    if (card && view !== 'home') {
      markSeen()
      setCard(false)
    }
  }, [card, view])
  return (
    <>
      {card && view === 'home' && (
        <aside className="welcome-card" data-testid="welcome-card" aria-label="Welcome">
          <strong>Welcome to CreatorLand</strong>
          <p>New here? A one-minute guide covers importing, editing, shortcuts and export.</p>
          <div className="welcome-card__actions">
            <button type="button" className="btn btn--small" onClick={() => (markSeen(), setCard(false))}>
              Not now
            </button>
            <button type="button" className="btn btn--primary btn--small" data-testid="welcome-open" onClick={() => window.dispatchEvent(new Event(GETTING_STARTED_EVENT))}>
              Getting started
            </button>
          </div>
        </aside>
      )}
      {open && (
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal getting-started" role="dialog" aria-label="Getting started" data-testid="getting-started" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
            <header className="modal__header">
              <BookOpen size={15} />
              <h2>Getting started</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setOpen(false)} autoFocus>
                <X size={15} />
              </button>
            </header>
            <div className="modal__body">
              <ol className="getting-started__steps">
                {STEPS.map((s) => (
                  <li key={s.title}>
                    <strong>{s.title}</strong>
                    <p>{s.body()}</p>
                  </li>
                ))}
              </ol>
            </div>
            <footer className="modal__footer">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setOpen(false)
                  window.dispatchEvent(new Event(SHORTCUTS_DIALOG_EVENT))
                }}
              >
                All keyboard shortcuts
              </button>
              <button type="button" className="btn btn--primary" onClick={() => setOpen(false)}>
                Done
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  )
}
