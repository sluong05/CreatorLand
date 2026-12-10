/** IPC for the user's library data (favourites, recents, presets, brand kit). */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC, type Result } from '../../shared/ipc'
import type { UserLibrary } from '../../core/library/userLibrary'
import { MEDIA_EXTENSIONS } from '../../shared/mediaFormats'
import { registerPaths } from '../media/pathPolicy'
import { UserLibraryStore } from './userLibraryStore'

export function registerUserLibraryIpc(): void {
  const store = UserLibraryStore.inDir(app.getPath('userData'))
  ipcMain.handle(IPC.userLibraryGet, async (): Promise<UserLibrary> => {
    const lib = await store.get()
    // Brand logos are image files the user chose earlier: let the renderer read them again.
    const ok = new Set(await registerPaths(lib.brand.logos.map((l) => l.path)))
    return { ...lib, brand: { ...lib.brand, logos: lib.brand.logos.filter((l) => ok.has(l.path)) } }
  })
  ipcMain.handle(IPC.userLibrarySet, async (_e, lib: unknown): Promise<Result<UserLibrary>> => {
    try {
      return { ok: true, value: await store.set(lib) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(IPC.userLibraryPickLogos, async (e): Promise<string[]> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: 'Add logos to your brand kit',
      buttonLabel: 'Add',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: [...MEDIA_EXTENSIONS.image] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled) return []
    return registerPaths(r.filePaths)
  })
}
