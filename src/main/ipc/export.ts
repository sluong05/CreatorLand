/** IPC for export: queue control for the editor window, pipeline calls for export worker windows. */
import { join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { extensionFor, type ExportFormat } from '../../shared/export'
import { IPC, type Result } from '../../shared/ipc'
import { exportCapabilities } from '../export/encoders'
import { allowOutputPath, ExportManager } from '../export/manager'

let manager: ExportManager | null = null

function rendererEntry() {
  return {
    preload: join(__dirname, '../preload/index.js'),
    load: async (w: BrowserWindow, hash: string) => {
      const devUrl = process.env['ELECTRON_RENDERER_URL']
      if (!app.isPackaged && devUrl) await w.loadURL(`${devUrl}#${hash}`)
      else await w.loadFile(join(__dirname, '../renderer/index.html'), { hash })
    }
  }
}

export function exportManager(): ExportManager {
  if (!manager) manager = new ExportManager(rendererEntry())
  return manager
}

const FILTER_NAMES: Record<ExportFormat, string> = {
  mp4: 'MP4 video',
  mov: 'QuickTime movie',
  webm: 'WebM video',
  mp3: 'MP3 audio',
  wav: 'WAV audio',
  m4a: 'M4A audio',
  flac: 'FLAC audio',
  png: 'PNG image',
  jpg: 'JPEG image',
  gif: 'Animated GIF'
}

const err = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function registerExportIpc(): void {
  const m = exportManager()

  ipcMain.handle(IPC.exportCapabilities, () => exportCapabilities())

  ipcMain.handle(IPC.exportChooseOutput, async (e, name: unknown, format: unknown): Promise<string | null> => {
    const fmt = format as ExportFormat
    if (!(fmt in FILTER_NAMES)) return null
    const ext = extensionFor(fmt)
    const base = (typeof name === 'string' ? name : 'Export').replace(/[\\/:*?"<>|\0]/g, '_').slice(0, 200) || 'Export'
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.SaveDialogOptions = {
      title: 'Export',
      defaultPath: join(app.getPath('videos'), `${base}.${ext}`),
      filters: [{ name: FILTER_NAMES[fmt], extensions: [ext] }],
      properties: ['createDirectory', 'showOverwriteConfirmation']
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    let p = r.filePath
    if (!p.toLowerCase().endsWith(`.${ext}`)) p += `.${ext}`
    allowOutputPath(p)
    return p
  })

  ipcMain.handle(IPC.exportStart, async (_e, project: unknown, settings: unknown): Promise<Result<unknown>> => {
    try {
      return { ok: true, value: await m.enqueue(project, settings) }
    } catch (e) {
      return { ok: false, error: err(e) }
    }
  })
  ipcMain.handle(IPC.exportStartBatch, async (_e, project: unknown, settings: unknown, items: unknown): Promise<Result<unknown>> => {
    try {
      return { ok: true, value: await m.enqueueBatch(project, settings, items) }
    } catch (e) {
      return { ok: false, error: err(e) }
    }
  })
  ipcMain.handle(IPC.exportCancel, (_e, id: unknown) => (typeof id === 'string' ? m.cancel(id) : false))
  ipcMain.handle(IPC.exportList, () => m.list())
  ipcMain.handle(IPC.exportClearHistory, () => m.clearHistory())

  // Only files this app exported can be revealed/opened.
  const known = (p: unknown): p is string => typeof p === 'string' && m.list().history.some((j) => j.state === 'done' && j.outputFiles.includes(p))
  ipcMain.handle(IPC.exportReveal, (_e, p: unknown) => {
    if (known(p)) shell.showItemInFolder(p)
  })
  ipcMain.handle(IPC.exportOpen, async (_e, p: unknown) => {
    if (known(p)) await shell.openPath(p)
  })

  // Worker pipeline (sender is verified against the running job's worker window).
  ipcMain.handle(IPC.exportWorkerInit, (e, id: unknown) => m.workerInit(e.sender, id))
  ipcMain.handle(IPC.exportWorkerAudio, (e, id: unknown, data: unknown) => m.workerAudio(e.sender, id, data))
  ipcMain.handle(IPC.exportWorkerBegin, (e, id: unknown, size: unknown) => m.workerBegin(e.sender, id, size))
  ipcMain.handle(IPC.exportWorkerFrame, (e, id: unknown, data: unknown) => m.workerFrame(e.sender, id, data))
  ipcMain.handle(IPC.exportWorkerFinish, (e, id: unknown) => m.workerFinish(e.sender, id))
  ipcMain.handle(IPC.exportWorkerFail, (e, id: unknown, msg: unknown) => m.workerFail(e.sender, id, msg))
  ipcMain.handle(IPC.exportWorkerOverlay, (e, id: unknown, index: unknown, png: unknown) => m.workerOverlay(e.sender, id, index, png))
  ipcMain.handle(IPC.exportWorkerDirect, (e, id: unknown, spec: unknown) => m.workerDirect(e.sender, id, spec))
  ipcMain.handle(IPC.exportWorkerHlgProbe, (e, id: unknown, mediaId: unknown) => m.workerHlgProbe(e.sender, id, mediaId))
  ipcMain.handle(IPC.exportWorkerRenderBegin, (e, id: unknown, index: unknown, frames: unknown, total: unknown, size: unknown, key: unknown) => m.workerRenderBegin(e.sender, id, index, frames, total, size, key))
  ipcMain.handle(IPC.exportWorkerRenderReuse, (e, id: unknown, index: unknown, frames: unknown, total: unknown, size: unknown, key: unknown) => m.workerRenderReuse(e.sender, id, index, frames, total, size, key))
  ipcMain.handle(IPC.exportWorkerFrameSegment, (e, id: unknown, key: unknown, frames: unknown, store: unknown) => m.workerFrameSegment(e.sender, id, key, frames, store))
  ipcMain.handle(IPC.exportWorkerRenderFrame, (e, id: unknown, data: unknown) => m.workerRenderFrame(e.sender, id, data))
  ipcMain.handle(IPC.exportWorkerRenderEnd, (e, id: unknown) => m.workerRenderEnd(e.sender, id))
  ipcMain.handle(IPC.exportWorkerEncodedBegin, (e, id: unknown, info: unknown) => m.workerEncodedBegin(e.sender, id, info))
  ipcMain.handle(IPC.exportWorkerEncodedChunk, (e, id: unknown, data: unknown, frames: unknown) => m.workerEncodedChunk(e.sender, id, data, frames))
  ipcMain.handle(IPC.exportWorkerEncodedAbort, (e, id: unknown) => m.workerEncodedAbort(e.sender, id))
  ipcMain.handle(IPC.exportWorkerNote, (e, id: unknown, note: unknown) => m.workerNote(e.sender, id, note))
}
