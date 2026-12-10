/**
 * Registers all ipcMain handlers. Each module owns a `register*Ipc()` function;
 * add new modules (persistence, export, ...) here.
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain } from 'electron'
import { IPC, type AppInfo, type MediaProbe, type NativeEditCommand, type Result } from '../../shared/ipc'
import { ALL_MEDIA_EXTENSIONS, MEDIA_EXTENSIONS } from '../../shared/mediaFormats'
import { isAllowed, registerPaths } from '../media/pathPolicy'
import { probeMedia } from '../media/probe'
import { encodeImageSequence } from '../media/imageSequence'
import { binaryPaths, ffmpegVersion } from '../services/ffmpeg'
import { registerTextIpc } from '../text/ipc'
import { registerMediaLibraryIpc } from './media'
import { registerAnalysisIpc } from '../analysis/ipc'
import { registerAudioIpc } from './audio'
import { registerProjectIpc } from './project'
import { registerExportIpc } from './export'
import { registerAiIpc } from '../ai/ipc'
import { registerLibraryIpc } from '../library/ipc'
import { registerEditTemplateIpc } from '../templates/ipc'
import { registerSmartCutIpc } from '../media/smartCutIpc'
import { registerColorIpc } from '../color/ipc'
import { registerUserLibraryIpc } from '../library/userLibraryIpc'
import { registerProjectToolsIpc } from './projectTools'
import { registerRecordIpc } from './record'
import { registerRenderCacheIpc } from '../render/ipc'

const NATIVE_EDIT: readonly NativeEditCommand[] = ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'delete']

export function registerAppIpc(): void {
  ipcMain.handle(IPC.appGetInfo, async (): Promise<AppInfo> => {
    const bins = binaryPaths()
    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      ffmpegPath: bins.ffmpeg,
      ffprobePath: bins.ffprobe,
      ffmpegVersion: await ffmpegVersion(),
      userDataPath: app.getPath('userData')
    }
  })

  ipcMain.handle(IPC.appCopyText, (_e, text: unknown) => {
    if (typeof text !== 'string' || text.length > 1_000_000) return false
    clipboard.writeText(text)
    return true
  })

  ipcMain.handle(IPC.appNativeEdit, (e, cmd: unknown) => {
    if (!NATIVE_EDIT.includes(cmd as NativeEditCommand)) return
    const wc = e.sender
    switch (cmd as NativeEditCommand) {
      case 'undo':
        return wc.undo()
      case 'redo':
        return wc.redo()
      case 'cut':
        return wc.cut()
      case 'copy':
        return wc.copy()
      case 'paste':
        return wc.paste()
      case 'selectAll':
        return wc.selectAll()
      case 'delete':
        return wc.delete()
    }
  })

  ipcMain.handle(IPC.appSetTitle, (e, edited: unknown) => {
    BrowserWindow.fromWebContents(e.sender)?.setDocumentEdited(edited === true)
  })
}

export function registerMediaIpc(): void {
  ipcMain.handle(IPC.dialogOpenMedia, async (e): Promise<string[]> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: 'Import Media',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'All Media', extensions: [...ALL_MEDIA_EXTENSIONS] },
        { name: 'Video', extensions: [...MEDIA_EXTENSIONS.video] },
        { name: 'Images', extensions: [...MEDIA_EXTENSIONS.image] },
        { name: 'Audio', extensions: [...MEDIA_EXTENSIONS.audio] }
      ]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled) return []
    return registerPaths(r.filePaths)
  })

  ipcMain.handle(IPC.mediaRegister, (_e, paths: unknown) => registerPaths(paths))

  ipcMain.handle(IPC.mediaEncodeSequence, async (_e, paths: unknown, fps: unknown): Promise<Result<string>> => {
    if (!Array.isArray(paths) || !paths.length || paths.length > 100_000 || !paths.every((p) => typeof p === 'string' && isAllowed(p))) return { ok: false, error: 'Files have not been imported' }
    try {
      const out = await encodeImageSequence(paths as string[], Number(fps))
      const [registered] = await registerPaths([out])
      return registered ? { ok: true, value: registered } : { ok: false, error: 'Could not open the encoded video' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(IPC.mediaProbe, async (_e, path: unknown): Promise<Result<MediaProbe>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: await probeMedia(path) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
}

export function registerAllIpc(): void {
  registerAppIpc()
  registerMediaIpc()
  registerTextIpc()
  registerMediaLibraryIpc()
  registerAnalysisIpc()
  registerAudioIpc()
  registerProjectIpc()
  registerExportIpc()
  registerAiIpc()
  registerLibraryIpc()
  registerEditTemplateIpc()
  registerSmartCutIpc()
  registerColorIpc()
  registerUserLibraryIpc()
  registerProjectToolsIpc()
  registerRecordIpc()
  registerRenderCacheIpc()
}
