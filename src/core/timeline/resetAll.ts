/**
 * VE-018 "Reset all": every attribute group of the clips back to the values a
 * new clip has (per-section resets are core/timeline/groupDefaults.ts), in one
 * undo step. Speed is left alone (it changes the clip's length on the
 * timeline; the Speed section has its own reset), as are content, timing,
 * name and media. Clips on locked tracks are skipped.
 */
import { getTrack } from '../model/queries'
import type { Clip, Id, Project } from '../model/types'
import { clipAttributeGroups, type AttributeGroupId } from './attributes'
import { groupIsDefault, resetGroup } from './groupDefaults'
import { TimelineError } from './operations'

const KEEP: ReadonlySet<AttributeGroupId> = new Set(['speed'])

/** Groups "Reset all" would change on this clip (not already at defaults). */
export function resettableGroups(c: Clip): AttributeGroupId[] {
  return clipAttributeGroups(c).filter((g) => !KEEP.has(g) && !groupIsDefault(c, g))
}

/** Reset every group (except speed) on the clips. Returns how many groups were reset; throws when nothing changed. */
export function resetAllProperties(p: Project, ids: readonly Id[]): number {
  let n = 0
  for (const id of [...new Set(ids)]) {
    const c = p.clips[id]
    if (!c || getTrack(p, c.trackId)?.locked) continue
    for (const g of resettableGroups(c)) {
      resetGroup(p, [id], g)
      n++
    }
  }
  if (!n) throw new TimelineError('Nothing to reset: the properties are already at their defaults')
  return n
}
