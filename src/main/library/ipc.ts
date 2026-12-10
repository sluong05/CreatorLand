/** IPC for the built-in content library and user packs. See library.ts. */
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { IPC, type LibraryPackKind, type PackInfo, type Result } from '../../shared/ipc'
import { registerPaths } from '../media/pathPolicy'
import {
  PACK_EXTENSIONS,
  builtinSoundPath,
  cachedStickerPath,
  exposeLibrary,
  importPack,
  listPacks,
  readLut,
  registerPackFiles,
  removePack,
  removePackFile,
  renamePackFile,
  storeSticker
} from './library'
import { loadSfxCatalog, sfxPreviewPath, sfxProjectPath } from './sfx'

const KINDS: readonly LibraryPackKind[] = ['stickers', 'sounds', 'luts']
const isKind = (k: unknown): k is LibraryPackKind => KINDS.includes(k as LibraryPackKind)
const err = (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) })

async function registered(path: string): Promise<string> {
  const [p] = await registerPaths([path])
  if (!p) throw new Error('Generated file could not be registered')
  return p
}

export function registerLibraryIpc(): void {
  void exposeLibrary()

  ipcMain.handle(IPC.librarySoundPath, async (_e, id: unknown): Promise<Result<string>> => {
    if (typeof id !== 'string') return { ok: false, error: 'Invalid sound id' }
    try {
      return { ok: true, value: await registered(await builtinSoundPath(id)) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.librarySfxCatalog, () => loadSfxCatalog())

  ipcMain.handle(IPC.librarySfxPath, async (_e, id: unknown, purpose: unknown): Promise<Result<string>> => {
    if (typeof id !== 'string' || id.length > 200) return { ok: false, error: 'Invalid sound id' }
    try {
      return { ok: true, value: await registered(purpose === 'project' ? await sfxProjectPath(id) : await sfxPreviewPath(id)) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.libraryStickerPath, async (_e, id: unknown): Promise<string | null> => {
    if (typeof id !== 'string') return null
    const p = await cachedStickerPath(id)
    return p ? registered(p) : null
  })

  ipcMain.handle(IPC.libraryStoreSticker, async (_e, id: unknown, png: unknown): Promise<Result<string>> => {
    if (typeof id !== 'string' || !(png instanceof Uint8Array)) return { ok: false, error: 'Invalid sticker' }
    try {
      return { ok: true, value: await registered(await storeSticker(id, png)) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.libraryListPacks, async (_e, kind: unknown): Promise<PackInfo[]> => {
    if (!isKind(kind)) return []
    const packs = await listPacks(kind)
    await registerPackFiles(packs)
    return packs
  })

  ipcMain.handle(IPC.libraryImportPack, async (e, kind: unknown): Promise<Result<PackInfo> | null> => {
    if (!isKind(kind)) return { ok: false, error: 'Invalid pack kind' }
    const win = BrowserWindow.fromWebContents(e.sender)
    const label = { stickers: 'Stickers', sounds: 'Sounds', luts: 'LUTs (.cube, .3dl)' }[kind]
    const opts: Electron.OpenDialogOptions = {
      title: `Import ${label} pack: choose a folder or files`,
      buttonLabel: 'Import',
      // macOS allows picking files and folders together.
      properties: ['openFile', 'openDirectory', 'multiSelections'],
      filters: [{ name: label, extensions: [...PACK_EXTENSIONS[kind]] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths.length) return null
    try {
      const pack = await importPack(kind, r.filePaths)
      await registerPackFiles([pack])
      return { ok: true, value: { name: pack.name, files: pack.files } }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.libraryRemovePackFile, async (_e, kind: unknown, pack: unknown, file: unknown): Promise<boolean> => {
    if (!isKind(kind) || typeof pack !== 'string' || typeof file !== 'string') return false
    return removePackFile(kind, pack, file)
  })

  ipcMain.handle(IPC.libraryRenamePackFile, async (_e, kind: unknown, pack: unknown, file: unknown, name: unknown): Promise<Result<string>> => {
    if (!isKind(kind) || typeof pack !== 'string' || typeof file !== 'string' || typeof name !== 'string') return { ok: false, error: 'Invalid request' }
    try {
      return { ok: true, value: await renamePackFile(kind, pack, file, name) }
    } catch (e) {
      return err(e)
    }
  })

  ipcMain.handle(IPC.libraryRemovePack, async (_e, kind: unknown, name: unknown): Promise<boolean> => {
    if (!isKind(kind) || typeof name !== 'string') return false
    return removePack(kind, name)
  })

  ipcMain.handle(IPC.libraryReadLut, async (_e, id: unknown): Promise<Result<string>> => {
    if (typeof id !== 'string') return { ok: false, error: 'Invalid LUT id' }
    try {
      return { ok: true, value: await readLut(id) }
    } catch (e) {
      return err(e)
    }
  })
}
