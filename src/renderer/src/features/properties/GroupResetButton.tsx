/**
 * Reset button for a properties-panel section (UI-013): puts the section's
 * attribute group back to the values a new clip has (core groupDefaults), as
 * one undo step. Disabled when the group is already at its defaults.
 */
import { RotateCcw } from 'lucide-react'
import { attributeGroup, type AttributeGroupId } from '@core/timeline/attributes'
import { groupIsDefault, resetGroup } from '@core/timeline/groupDefaults'
import type { Id } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'

export function resetClipGroup(clipId: Id, group: AttributeGroupId): boolean {
  const label = attributeGroup(group).label
  const r = editorStore.getState().apply(`Reset ${label.toLowerCase()}`, (p) => void resetGroup(p, [clipId], group))
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

export function GroupResetButton({ clipId, group }: { clipId: Id; group: AttributeGroupId }) {
  const atDefault = useEditor((s) => {
    const c = s.project.clips[clipId]
    return !c || groupIsDefault(c, group)
  })
  const label = attributeGroup(group).label.toLowerCase()
  return (
    <span className="group-reset" data-testid={`reset-${group}`}>
      <IconButton icon={<RotateCcw size={12} />} label={`Reset ${label}`} disabled={atDefault} onClick={() => resetClipGroup(clipId, group)} />
    </span>
  )
}
