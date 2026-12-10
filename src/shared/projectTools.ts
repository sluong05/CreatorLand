/**
 * Stream 2F IPC (project tools): cover images, version history, the projects
 * folder setting, folder import, copying imported media into the project and
 * interface zoom. Handlers: src/main/ipc/projectTools.ts; bridge: preload
 * `window.creatorland.projectTools`.
 */
import type { OpenedProject, Result } from './ipc'

export const PROJECT_TOOLS_IPC = {
  writeCover: 'projectTools:writeCover',
  saveCoverImage: 'projectTools:saveCoverImage',
  versions: 'projectTools:versions',
  restoreVersion: 'projectTools:restoreVersion',
  setVersionPolicy: 'projectTools:setVersionPolicy',
  location: 'projectTools:location',
  chooseLocation: 'projectTools:chooseLocation',
  resetLocation: 'projectTools:resetLocation',
  openMediaFolder: 'projectTools:openMediaFolder',
  expandFolders: 'projectTools:expandFolders',
  copyIntoProject: 'projectTools:copyIntoProject'
} as const

export interface ProjectVersionInfo {
  id: string
  savedAt: string
  name: string
  clipCount: number
  trackCount: number
  /** µs */
  duration: number
  reason: 'save' | 'autosave'
}

export interface ProjectsLocation {
  /** Folder new projects are saved to (and listed from). */
  projectsDir: string
  defaultDir: string
  /** A folder other than the default was chosen. */
  custom: boolean
  /** The chosen folder is not reachable right now (the default is used). */
  unavailable: boolean
}

/** Media found in chosen/dropped folders: registered paths with the subfolders they were in. */
export interface FolderImport {
  files: { path: string; folders: string[] }[]
  /** Non-media / hidden / unreadable files that were skipped. */
  skipped: number
}

export interface ProjectToolsApi {
  /** Store (or delete with null) the rendered cover JPEG of a project; returns its path (for export embedding). */
  writeCover(projectId: string, jpeg: Uint8Array | null): Promise<Result<string | null>>
  /** Save dialog, then write the cover image there. Value null = cancelled. */
  saveCoverImage(bytes: Uint8Array, name: string, ext: 'jpg' | 'png'): Promise<Result<string | null>>
  versions(projectId: string): Promise<Result<ProjectVersionInfo[]>>
  /** A version as a new, unsaved copy of the project. */
  restoreVersion(projectId: string, versionId: string): Promise<Result<OpenedProject>>
  setVersionPolicy(policy: { keep: number; intervalMin: number }): Promise<void>
  location(): Promise<Result<ProjectsLocation>>
  /** Folder dialog; null = cancelled. */
  chooseLocation(): Promise<Result<ProjectsLocation | null>>
  resetLocation(): Promise<Result<ProjectsLocation>>
  /** Folder dialog for "Import folder…". null = cancelled. */
  openMediaFolder(): Promise<FolderImport | null>
  /** Dropped paths: folders are walked (recursively), files pass through. */
  expandFolders(paths: string[]): Promise<FolderImport>
  /** Copy media files into the project's media folder; returns original → copy for each copied file. */
  copyIntoProject(paths: string[], projectId: string, projectName: string): Promise<Result<Record<string, string>>>
  /** Interface zoom (0.8 … 1.5), applied by the preload with webFrame. */
  setZoom(factor: number): void
  getZoom(): number
}
