/**
 * Opening .cland project files from macOS (Finder double-click, "Open With",
 * dropping a file on the Dock icon) and from the command line.
 *
 * macOS delivers these through `open-file`, often BEFORE the app is ready or
 * the renderer has loaded, so paths are queued here and the renderer pulls
 * them with `app.takeOpenFiles()` once it starts (and whenever it is told
 * more are waiting). Only `.cland` paths are accepted; each is added to the
 * project-path allowlist so `project.open(path)` will load it.
 */
import { app, ipcMain, type BrowserWindow } from 'electron'
import { IPC } from '../shared/ipc'
import { allowOpenedProjectFile } from './ipc/project'

const queue: string[] = []
let getWindow: () => BrowserWindow | null = () => null
let ensureWindow: () => void = () => undefined

/** Queue a path if it is a project file; returns true when accepted. */
export function requestOpenFile(path: unknown): boolean {
  const p = allowOpenedProjectFile(path)
  if (!p) return false
  if (!queue.includes(p)) queue.push(p)
  if (!app.isReady()) return true
  const win = getWindow()
  if (!win) {
    ensureWindow()
    return true
  }
  if (win.isMinimized()) win.restore()
  win.focus()
  if (!win.webContents.isLoading()) win.webContents.send(IPC.appOpenFilesPending)
  return true
}

/** Project files in a process argv (`CreatorLand /path/a.cland`, second-instance launches). */
export function openFilesFromArgv(argv: readonly string[]): void {
  for (const a of argv.slice(1)) if (!a.startsWith('-')) requestOpenFile(a)
}

/** Must run before `app.whenReady()` so launch-time `open-file` events are not lost. */
export function installOpenFileHandling(opts: { getWindow: () => BrowserWindow | null; ensureWindow: () => void }): void {
  getWindow = opts.getWindow
  ensureWindow = opts.ensureWindow
  app.on('open-file', (e, path) => {
    e.preventDefault()
    requestOpenFile(path)
  })
}

export function registerOpenFilesIpc(): void {
  ipcMain.handle(IPC.appTakeOpenFiles, () => queue.splice(0, queue.length))
}

/** Test hook: queued paths without consuming them. */
export function pendingOpenFiles(): readonly string[] {
  return queue
}
