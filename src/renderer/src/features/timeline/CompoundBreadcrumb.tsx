/**
 * Breadcrumb shown above the tracks while a compound clip is open for editing
 * (core/timeline/compound.ts): "Main timeline › Compound 1 › Compound 2".
 * Clicking a level closes the compound clips below it.
 */
import { ChevronRight, Layers } from 'lucide-react'
import { useEditor } from '../../state/editor'
import { closeCompoundLevels } from '../../app/commands'

export function CompoundBreadcrumb() {
  const frames = useEditor((s) => s.project.openSequences)
  const sequences = useEditor((s) => s.project.sequences)
  if (!frames?.length) return null
  const names = frames.map((f) => sequences?.[f.sequenceId]?.name ?? 'Compound')
  return (
    <nav className="compound-crumbs" aria-label="Compound clip path" data-testid="compound-crumbs">
      <Layers size={13} />
      <button className="btn btn--small" data-testid="compound-crumb-root" title="Back to the main timeline" onClick={() => closeCompoundLevels(Infinity)}>
        Main timeline
      </button>
      {names.map((name, i) => {
        const last = i === names.length - 1
        return (
          <span key={`${i}-${frames[i].sequenceId}`} style={{ display: 'contents' }}>
            <ChevronRight size={13} className="compound-crumbs__sep" />
            {last ? (
              <span className="compound-crumbs__current" data-testid="compound-crumb-current">
                {name}
              </span>
            ) : (
              <button className="btn btn--small" title={`Back to ${name}`} onClick={() => closeCompoundLevels(names.length - 1 - i)}>
                {name}
              </button>
            )}
          </span>
        )
      })}
    </nav>
  )
}
