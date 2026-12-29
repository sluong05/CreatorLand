/** IPC for screen / camera recording (MI-023 / MI-024); see main/media/capture.ts. */
import { BrowserWindow, ipcMain } from 'electron'
import { IPC, type CaptureSource, type RecordSessionInfo, type Result } from '../../shared/ipc'
import { appendTake, beginTake, cancelTake, captureAccess, captureSources, finishTake, installDisplayMediaHandler, selectCaptureSource } from '../media/capture'
import { endRecordSession, startRecordSession } from '../media/recordSession'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function registerRecordIpc(): void {
  installDisplayMediaHandler()
  ipcMain.handle(IPC.recordSources, async (e): Promise<Result<CaptureSource[]>> => {
    try {
      return { ok: true, value: await captureSources(BrowserWindow.fromWebContents(e.sender)?.getMediaSourceId()) }
    } catch (err) {
      return { ok: false, error: `Could not list screens: ${errMsg(err)}` }
    }
  })
  ipcMain.handle(IPC.recordSelectSource, (_e, id: unknown) => selectCaptureSource(id))
  ipcMain.handle(IPC.recordAccess, (_e, kind: unknown) => captureAccess(kind))
  ipcMain.handle(IPC.recordBegin, async (_e, kind: unknown): Promise<Result<string>> => {
    try {
      return { ok: true, value: await beginTake(kind) }
    } catch (e) {
      return { ok: false, error: errMsg(e) }
    }
  })
  ipcMain.handle(IPC.recordChunk, async (_e, id: unknown, bytes: unknown): Promise<Result<true>> => {
    try {
      await appendTake(id, bytes)
      return { ok: true, value: true }
    } catch (e) {
      return { ok: false, error: errMsg(e) }
    }
  })
  ipcMain.handle(IPC.recordFinish, async (e, id: unknown, durationMs: unknown): Promise<Result<string>> => {
    try {
      const value = await finishTake(id, durationMs, (ratio) => {
        if (!e.sender.isDestroyed()) e.sender.send(IPC.recordProgress, id, ratio)
      })
      return { ok: true, value }
    } catch (err) {
      return { ok: false, error: `Saving the recording failed: ${errMsg(err)}` }
    }
  })
  ipcMain.handle(IPC.recordCancel, (_e, id: unknown) => cancelTake(id))
  ipcMain.handle(IPC.recordSessionStart, async (e, hide: unknown): Promise<RecordSessionInfo> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    return win ? startRecordSession(win, hide === true) : { hidden: false, shortcut: false }
  })
  ipcMain.handle(IPC.recordSessionEnd, () => endRecordSession())
}
