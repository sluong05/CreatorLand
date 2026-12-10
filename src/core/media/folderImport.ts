/**
 * Importing whole folders (MI-003): recreate the dropped/chosen folder tree as
 * media library folders. An existing folder with the same name (any case) in
 * the same place is reused, so importing the same folder twice doesn't make
 * "Shoot 2". Use inside editorStore.apply.
 */
import type { Id, Project } from '../model/types'
import { createFolder } from './library'

/** Folder id for a chain of names under `parentId` (created as needed). */
export function ensureFolderPath(p: Project, names: readonly string[], parentId: Id | null = null): Id | null {
  let parent = parentId && p.mediaFolders[parentId] ? parentId : null
  for (const raw of names) {
    const name = raw.trim()
    if (!name) continue
    const existing = Object.values(p.mediaFolders).find((f) => f.parentId === parent && f.name.toLowerCase() === name.toLowerCase())
    parent = existing ? existing.id : createFolder(p, name, parent).id
  }
  return parent
}

/** Distinct folder chains of an import, shortest first (parents before children). */
export function folderChains(files: readonly { folders: readonly string[] }[]): string[][] {
  const seen = new Map<string, string[]>()
  for (const f of files) for (let i = 1; i <= f.folders.length; i++) seen.set(f.folders.slice(0, i).join('\u0000'), f.folders.slice(0, i) as string[])
  return [...seen.values()].sort((a, b) => a.length - b.length)
}
