/**
 * "Apply to all" for a properties-panel section: copies that attribute group
 * from the clip to every clip of the same kind on its track (core
 * applyGroupToAll), as one undo step. Hidden when there is no other such clip.
 */
import '../../styles/attributes.css'
import { applyToAllTargets, attributeGroup, type AttributeGroupId } from '@core/timeline/attributes'
import type { Id } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { applyToAll } from './attributesState'

export function ApplyToAllButton({ clipId, group }: { clipId: Id; group: AttributeGroupId }) {
  const n = useEditor((s) => applyToAllTargets(s.project, clipId, group).length)
  if (!n) return null
  const what = attributeGroup(group).label.toLowerCase()
  return (
    <button
      type="button"
      className="btn btn--small apply-all"
      data-testid={`apply-all-${group}`}
      data-tooltip={`Copy this clip's ${what} to the ${n} other clip${n === 1 ? '' : 's'} of this kind on its track`}
      onClick={() => applyToAll(clipId, group)}
    >
      Apply to all
    </button>
  )
}
