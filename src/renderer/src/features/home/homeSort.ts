/** Home screen project ordering (UI-005). Pure. */
import type { ProjectListing } from '@shared/ipc'

export type ProjectSort = 'updated' | 'created' | 'name' | 'duration' | 'size'

/** Newest / longest / largest first; names A→Z (natural order: "Clip 2" before "Clip 10"). */
export function sortProjects(list: readonly ProjectListing[], by: ProjectSort): ProjectListing[] {
  const out = [...list]
  const byName = (a: ProjectListing, b: ProjectListing) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  switch (by) {
    case 'name':
      return out.sort(byName)
    case 'created':
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byName(a, b))
    case 'duration':
      return out.sort((a, b) => b.duration - a.duration || byName(a, b))
    case 'size':
      return out.sort((a, b) => (b.fileSize ?? 0) - (a.fileSize ?? 0) || byName(a, b))
    default:
      return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || byName(a, b))
  }
}
