/**
 * "Paste attributes" dialog: tick which groups of the copied clip go onto the
 * selected clips. The choice is remembered for next time. One undo step.
 */
import { X } from 'lucide-react'
import '../../styles/attributes.css'
import { useMemo, useState } from 'react'
import { attributeGroup, type AttributeGroupId, type AttributeSnapshot } from '@core/timeline/attributes'
import type { Id } from '@core/model/types'
import { closePasteDialog, pasteableGroups, pasteAttributesNow, useAttributes } from './attributesState'

/** Groups ticked when the dialog opens: the last choice, or everything but Speed (it changes clip lengths). */
function initialTicks(available: AttributeGroupId[], last: AttributeGroupId[] | null): Set<AttributeGroupId> {
  const picked = available.filter((g) => (last ? last.includes(g) : g !== 'speed'))
  return new Set(picked.length ? picked : available)
}

function Dialog({ snapshot, targets }: { snapshot: AttributeSnapshot; targets: Id[] }) {
  const available = useMemo(() => pasteableGroups(snapshot, targets), [snapshot, targets])
  const last = useAttributes((s) => s.lastGroups)
  const [ticked, setTicked] = useState(() => initialTicks(available, last))
  const toggle = (g: AttributeGroupId, on: boolean) =>
    setTicked((cur) => {
      const next = new Set(cur)
      if (on) next.add(g)
      else next.delete(g)
      return next
    })
  const allOn = available.every((g) => ticked.has(g))
  const paste = () => {
    const groups = available.filter((g) => ticked.has(g))
    if (pasteAttributesNow(groups, targets)) closePasteDialog()
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closePasteDialog()}>
      <div
        className="modal paste-attrs"
        role="dialog"
        aria-label="Paste attributes"
        data-testid="paste-attributes-dialog"
        onKeyDown={(e) => {
          if (e.key === 'Escape') closePasteDialog()
          else if (e.key === 'Enter' && ticked.size) paste()
        }}
      >
        <header className="modal__header">
          <h2>Paste attributes</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={closePasteDialog}>
            <X size={16} />
          </button>
        </header>
        <div className="modal__body">
          <p className="library-note">
            From “{snapshot.sourceName}” onto {targets.length} clip{targets.length === 1 ? '' : 's'}. Settings the clips already have in the ticked groups are replaced, keyframes included.
          </p>
          <label className="prop-check paste-attrs__all">
            <input type="checkbox" checked={allOn} data-testid="paste-attr-all" onChange={(e) => setTicked(e.target.checked ? new Set(available) : new Set())} />
            All
          </label>
          <div className="paste-attrs__list">
            {available.map((g) => (
              <label key={g} className="prop-check">
                <input type="checkbox" checked={ticked.has(g)} data-testid={`paste-attr-${g}`} onChange={(e) => toggle(g, e.target.checked)} />
                {attributeGroup(g).label}
              </label>
            ))}
          </div>
        </div>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={closePasteDialog}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" data-testid="paste-attr-confirm" disabled={!ticked.size} autoFocus onClick={paste}>
            Paste
          </button>
        </footer>
      </div>
    </div>
  )
}

export function PasteAttributesDialog() {
  const snapshot = useAttributes((s) => s.snapshot)
  const targets = useAttributes((s) => s.pasteTargets)
  return snapshot && targets ? <Dialog key={targets.join(',')} snapshot={snapshot} targets={targets} /> : null
}
