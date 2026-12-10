/** IPC for the render cache (PF-006): editor requests, worker pipeline calls. */
import { join } from 'node:path'
import { app, ipcMain, type BrowserWindow } from 'electron'
import { RENDER_CACHE_IPC } from '../../shared/renderCache'
import { RenderCacheManager } from './renderCache'

let manager: RenderCacheManager | null = null

export function renderCacheManager(): RenderCacheManager {
  if (!manager) {
    manager = new RenderCacheManager({
      preload: join(__dirname, '../preload/index.js'),
      load: async (w: BrowserWindow, hash: string) => {
        const devUrl = process.env['ELECTRON_RENDERER_URL']
        if (!app.isPackaged && devUrl) await w.loadURL(`${devUrl}#${hash}`)
        else await w.loadFile(join(__dirname, '../renderer/index.html'), { hash })
      }
    })
  }
  return manager
}

export function registerRenderCacheIpc(): void {
  const m = renderCacheManager()
  const I = RENDER_CACHE_IPC
  ipcMain.handle(I.start, async (e, req: unknown) => {
    try {
      return { ok: true, jobId: await m.start(e.sender, req) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle(I.cancel, (_e, id: unknown) => m.cancel(id ?? undefined))
  ipcMain.handle(I.lookup, (_e, keys: unknown) => m.lookup(keys))
  ipcMain.handle(I.status, () => m.status())
  ipcMain.handle(I.workerInit, (e, id: unknown) => m.workerInit(e.sender, id))
  ipcMain.handle(I.workerBegin, (e, id: unknown, key: unknown, frames: unknown, size: unknown) => m.workerBegin(e.sender, id, key, frames, size))
  ipcMain.handle(I.workerFrame, (e, id: unknown, data: unknown) => m.workerFrame(e.sender, id, data))
  ipcMain.handle(I.workerEnd, (e, id: unknown) => m.workerEnd(e.sender, id))
  ipcMain.handle(I.workerDone, (e, id: unknown) => m.workerDone(e.sender, id))
  ipcMain.handle(I.workerFail, (e, id: unknown, msg: unknown) => m.workerFail(e.sender, id, msg))
}
