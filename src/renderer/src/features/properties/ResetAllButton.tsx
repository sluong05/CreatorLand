/** VE-018: "Reset all" in the clip header: every section back to a new clip's values (speed kept), one undo step. */
import { useMemo } from 'react'
import { resettableGroups } from '@core/timeline/resetAll'
import type { Clip } from '@core/model/types'
import { runCommand } from '../../app/commands'
import { useEditor } from '../../state/editor'

export function ResetAllButton({ clip }: { clip: Clip }) {
  const live = useEditor((s) => s.project.clips[clip.id])
  const n = useMemo(() => (live ? resettableGroups(live).length : 0), [live])
  return (
    <button type="button" className="btn btn--small" data-testid="reset-all-properties" disabled={!n} title="Put every section back to the values of a new clip (speed, timing and content stay)" onClick={() => runCommand('resetAllProperties')}>
      Reset all
    </button>
  )
}
