/**
 * Phone project storage: the same JSON `Project` the Mac app saves as .cland,
 * kept in the web view's local storage (persistent in the app's container),
 * with a small index for the home screen. Media live in Documents/Media.
 *
 * iOS moves the app's container when the app is updated, so absolute media
 * paths are re-rooted on load (anything under ".../Documents/").
 */
import { migrateProject } from '@core/model/migrations'
import { projectDuration } from '@core/model/queries'
import type { Project } from '@core/model/types'
import { CLNative, isNativeApp } from './platform/native'

export interface ProjectEntry {
  id: string
  name: string
  updatedAt: string
  duration: number
  aspect: string
}

const INDEX_KEY = 'clm.projects'
const projectKey = (id: string) => `clm.project.${id}`

export function listProjects(): ProjectEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]') as ProjectEntry[]
    return Array.isArray(list) ? list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : []
  } catch {
    return []
  }
}

function writeIndex(list: ProjectEntry[]): void {
  localStorage.setItem(INDEX_KEY, JSON.stringify(list))
}

export function saveProject(p: Project): void {
  const updatedAt = new Date().toISOString()
  const doc = { ...p, updatedAt }
  localStorage.setItem(projectKey(p.id), JSON.stringify(doc))
  const entry: ProjectEntry = { id: p.id, name: p.name, updatedAt, duration: projectDuration(p), aspect: `${p.settings.width}×${p.settings.height}` }
  writeIndex([entry, ...listProjects().filter((e) => e.id !== p.id)])
}

export async function loadProject(id: string): Promise<Project | null> {
  const raw = localStorage.getItem(projectKey(id))
  if (!raw) return null
  const p = migrateProject(JSON.parse(raw))
  if (isNativeApp) {
    const { documents } = await CLNative.paths()
    for (const m of Object.values(p.media)) m.path = reroot(m.path, documents)
  }
  return p
}

export function deleteProject(id: string): void {
  localStorage.removeItem(projectKey(id))
  writeIndex(listProjects().filter((e) => e.id !== id))
}

export function renameProject(id: string, name: string): void {
  const raw = localStorage.getItem(projectKey(id))
  if (!raw) return
  const doc = JSON.parse(raw) as Project
  doc.name = name
  localStorage.setItem(projectKey(id), JSON.stringify(doc))
  writeIndex(listProjects().map((e) => (e.id === id ? { ...e, name } : e)))
}

/** Move an absolute path under an old app container's Documents into the current one. */
export function reroot(path: string, documents: string): string {
  const i = path.indexOf('/Documents/')
  return i < 0 ? path : documents.replace(/\/$/, '') + path.slice(i + '/Documents'.length)
}
