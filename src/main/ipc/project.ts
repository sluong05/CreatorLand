/**
 * IPC for project persistence: dashboard listing, open/save/save as,
 * duplicate/rename/delete, templates, packaging, autosave and crash recovery.
 * Project files may only be touched if they live in the projects/templates
 * folders or the user chose them (dialog, recents, a project just saved).
 */
import { BrowserWindow, dialog, ipcMain, shell, app } from 'electron'
import { mkdir, stat } from 'node:fs/promises'
import { dirname, join, normalize } from 'node:path'
import { IPC, type ProjectListing, type Result } from '../../shared/ipc'
import type { Project } from '../../core/model/types'
import { mediaUrl } from '../../shared/mediaFormats'
import { allowPath, registerPaths } from '../media/pathPolicy'
import { poster } from '../media/derived'
import { AutosaveStore, RecentList } from '../persistence/autosave'
import { PROJECT_EXT, duplicateProjectFile, isProjectPath, listProjects, packageProject, readProjectFile, renameProjectFile, resolveMedia, uniquePath, withNewIdentity, writeProjectFile, type LoadedProject } from '../persistence/projectFiles'
import { projectsRoot, stateDir } from '../services/appPaths'
import { coverFileFor, projectLocations, versionStore } from './projectTools'

/** Where projects are saved: Settings > General (main/persistence/locations.ts), default <root>/Projects. */
const projectsDir = () => projectLocations().projectsDir()
const templatesDir = () => join(projectsRoot(), 'Templates')
let autosave: AutosaveStore
let recents: RecentList
const known = new Set<string>()

function inside(dir: string, p: string): boolean {
  return normalize(p).startsWith(normalize(dir) + '/')
}

/** Let the renderer open a project file the OS handed us (Finder double-click, Dock drop). */
export function allowOpenedProjectFile(p: unknown): string | null {
  if (!isProjectPath(p)) return null
  const n = normalize(p)
  known.add(n)
  return n
}

function requireProjectPath(p: unknown): string {
  if (!isProjectPath(p)) throw new Error('Not a CreatorLand project file')
  const n = normalize(p)
  if (!known.has(n) && !inside(projectsDir(), n) && !inside(templatesDir(), n)) throw new Error('Project file was not opened in CreatorLand')
  return n
}

function wrap<T>(fn: (...args: unknown[]) => Promise<T>) {
  return async (_e: Electron.IpcMainInvokeEvent, ...args: unknown[]): Promise<Result<T>> => {
    try {
      return { ok: true, value: await fn(...args) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }
}

function requireProject(p: unknown): Project {
  if (!p || typeof p !== 'object' || typeof (p as Project).id !== 'string' || typeof (p as Project).media !== 'object') throw new Error('Invalid project')
  return p as Project
}

/** Grant the renderer read access to a loaded project's media. */
async function afterLoad(l: LoadedProject): Promise<LoadedProject> {
  await registerPaths(Object.values(l.project.media).filter((m) => !m.missing).map((m) => m.path))
  known.add(l.path)
  if (!inside(templatesDir(), l.path)) await addRecent(l.path)
  return l
}

async function coverUrl(path?: string, projectId?: string, custom?: boolean): Promise<string | undefined> {
  // A cover chosen in the editor (rendered by the renderer into <state>/Covers) wins.
  if (custom && projectId) {
    const file = coverFileFor(projectId)
    const st = await stat(file).catch(() => null)
    if (st) {
      const [ok] = await registerPaths([file])
      if (ok) return `${mediaUrl(ok)}?v=${Math.round(st.mtimeMs)}`
    }
  }
  if (!path) return undefined
  try {
    const [ok] = await registerPaths([path])
    return ok ? mediaUrl(await poster(ok, { height: 240 })) : undefined
  } catch {
    return undefined
  }
}

async function listing(dirs: string[], extra: string[]): Promise<ProjectListing[]> {
  const list = await listProjects(dirs, extra)
  for (const s of list) known.add(s.path)
  return Promise.all(
    list.map(async (s) => ({
      ...s,
      coverUrl: await coverUrl(s.coverMediaPath, s.id, s.hasCover),
      fileSize: (await stat(s.path).catch(() => null))?.size,
      inProjectsFolder: inside(projectsDir(), s.path)
    }))
  )
}

let recentsListener: ((paths: string[]) => void) | null = null
/** File > Open Recent and the Dock's recent documents follow this list (wired in main/index.ts). */
export function onRecentsChanged(fn: (paths: string[]) => void): void {
  recentsListener = fn
  if (recents) void recents.get().then(fn)
}
async function addRecent(p: string): Promise<void> {
  await recents.add(p)
  recentsListener?.(await recents.get())
}
async function replaceRecent(from: string, to: string | null): Promise<void> {
  await recents.replace(from, to)
  recentsListener?.(await recents.get())
}
/** File > Open Recent > Clear Menu. */
export async function clearRecents(): Promise<void> {
  for (const p of await recents.get()) await recents.replace(p, null)
  recentsListener?.([])
}
/** Recent project files that still exist (menu). */
export async function recentProjects(): Promise<string[]> {
  return recents ? recents.get() : []
}

export function registerProjectIpc(): void {
  autosave = new AutosaveStore(stateDir('Autosave'))
  recents = new RecentList(join(stateDir('.'), 'recent-projects.json'))
  void recents.get().then((l) => recentsListener?.(l))

  ipcMain.handle(IPC.projectList, wrap(async () => listing([projectsDir()], await recents.get())))
  ipcMain.handle(IPC.projectListTemplates, wrap(async () => listing([templatesDir()], [])))
  ipcMain.handle(IPC.projectFolders, wrap(async () => ({ projects: projectsDir(), templates: templatesDir() })))

  ipcMain.handle(IPC.projectOpen, async (e, path: unknown): Promise<Result<LoadedProject | null>> => {
    try {
      let p: string
      if (path === undefined || path === null) {
        const win = BrowserWindow.fromWebContents(e.sender)
        await mkdir(projectsDir(), { recursive: true })
        const opts: Electron.OpenDialogOptions = { title: 'Open Project', defaultPath: projectsDir(), properties: ['openFile'], filters: [{ name: 'CreatorLand Project', extensions: [PROJECT_EXT] }] }
        const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
        if (r.canceled || !r.filePaths[0]) return { ok: true, value: null }
        if (!isProjectPath(r.filePaths[0])) throw new Error('Not a CreatorLand project file')
        p = normalize(r.filePaths[0])
        known.add(p)
      } else p = requireProjectPath(path)
      return { ok: true, value: await afterLoad(await readProjectFile(p)) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  /** Save to `path`, or (no path yet) to a new file in the projects folder named after the project. */
  ipcMain.handle(
    IPC.projectSave,
    wrap(async (project: unknown, path: unknown) => {
      const pr = requireProject(project)
      const dest = path ? requireProjectPath(path) : await uniquePath(projectsDir(), pr.name)
      await writeProjectFile(dest, pr)
      await versionStore().record(pr, 'save').catch((err) => console.warn('[versions]', err))
      known.add(dest)
      await addRecent(dest)
      await autosave.clear(pr.id)
      return dest
    })
  )

  ipcMain.handle(IPC.projectSaveAs, async (e, project: unknown): Promise<Result<string | null>> => {
    try {
      const pr = requireProject(project)
      await mkdir(projectsDir(), { recursive: true })
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.SaveDialogOptions = { title: 'Save Project As', defaultPath: await uniquePath(projectsDir(), pr.name), filters: [{ name: 'CreatorLand Project', extensions: [PROJECT_EXT] }] }
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return { ok: true, value: null }
      const dest = normalize(r.filePath.toLowerCase().endsWith(`.${PROJECT_EXT}`) ? r.filePath : `${r.filePath}.${PROJECT_EXT}`)
      await writeProjectFile(dest, pr)
      known.add(dest)
      await addRecent(dest)
      await autosave.clear(pr.id)
      return { ok: true, value: dest }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    IPC.projectRename,
    wrap(async (path: unknown, name: unknown) => {
      const from = requireProjectPath(path)
      const to = await renameProjectFile(from, String(name ?? ''))
      known.add(to)
      await replaceRecent(from, to)
      return to
    })
  )
  ipcMain.handle(
    IPC.projectDuplicate,
    wrap(async (path: unknown) => {
      const to = await duplicateProjectFile(requireProjectPath(path))
      known.add(to)
      return to
    })
  )
  /** Moves the file to the macOS Trash (recoverable), never a hard delete. */
  ipcMain.handle(
    IPC.projectDelete,
    wrap(async (path: unknown) => {
      const p = requireProjectPath(path)
      await shell.trashItem(p)
      await replaceRecent(p, null)
      known.delete(p)
    })
  )
  ipcMain.handle(
    IPC.projectReveal,
    wrap(async (path: unknown) => shell.showItemInFolder(requireProjectPath(path)))
  )

  ipcMain.handle(
    IPC.projectRevealFolder,
    wrap(async () => {
      await mkdir(projectsDir(), { recursive: true })
      const err = await shell.openPath(projectsDir())
      if (err) throw new Error(err)
    })
  )

  ipcMain.handle(
    IPC.projectSaveTemplate,
    wrap(async (project: unknown, name: unknown) => {
      const pr = withNewIdentity(requireProject(project), String(name || requireProject(project).name).trim() || 'Template')
      const dest = await uniquePath(templatesDir(), pr.name)
      await writeProjectFile(dest, pr)
      known.add(dest)
      return dest
    })
  )
  /** A new, unsaved project from a template (or any project file). */
  ipcMain.handle(
    IPC.projectFromTemplate,
    wrap(async (path: unknown) => {
      const l = await afterLoad(await readProjectFile(requireProjectPath(path)))
      return { ...l, project: withNewIdentity(l.project, 'Untitled Project'), path: null }
    })
  )

  ipcMain.handle(IPC.projectPackage, async (e, project: unknown): Promise<Result<{ dir: string; projectPath: string; copied: number; skipped: string[] } | null>> => {
    try {
      const pr = requireProject(project)
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.OpenDialogOptions = { title: 'Choose where to put the packaged project', properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('desktop') }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return { ok: true, value: null }
      const res = await packageProject(pr, r.filePaths[0], (p) => e.sender.send(IPC.projectPackageProgress, p))
      known.add(res.projectPath)
      allowPath(dirname(res.projectPath))
      return { ok: true, value: res }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    IPC.projectAutosave,
    wrap(async (project: unknown, path: unknown) => {
      const pr = requireProject(project)
      const wrote = await autosave.write(pr, typeof path === 'string' && isProjectPath(path) ? normalize(path) : null)
      if (wrote) await versionStore().record(pr, 'autosave').catch((err) => console.warn('[versions]', err))
    })
  )
  ipcMain.handle(
    IPC.projectClearAutosave,
    wrap(async (id: unknown) => {
      if (typeof id === 'string') await autosave.clear(id)
    })
  )
  ipcMain.handle(IPC.projectRecoverable, wrap(async () => autosave.list()))
  ipcMain.handle(
    IPC.projectRecover,
    wrap(async (id: unknown) => {
      if (typeof id !== 'string') throw new Error('Invalid id')
      const r = await autosave.read(id)
      if (r.projectPath) known.add(r.projectPath)
      const res = await resolveMedia(r.project, r.projectPath ? dirname(r.projectPath) : projectsDir())
      await registerPaths(Object.values(r.project.media).filter((m) => !m.missing).map((m) => m.path))
      return { project: r.project, path: r.projectPath, ...res }
    })
  )

  // Closing with unsaved changes: the renderer asks the user, then calls app:forceClose.
  let quitting = false
  app.on('before-quit', () => (quitting = true))
  ipcMain.handle(IPC.appForceClose, (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    win?.destroy()
    if (quitting || process.platform !== 'darwin') app.quit()
  })
}
