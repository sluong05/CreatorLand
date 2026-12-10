/** IPC for screen / camera recording (MI-023 / MI-024); see main/media/capture.ts. */
import { ipcMain } from 'electron'
import { IPC, type CaptureSource, type Result } from '../../shared/ipc'
import { appendTake, beginTake, cancelTake, captureAccess, captureSources, finishTake, installDisplayMediaHandler, selectCaptureSource } from '../media/capture'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))

export function registerRecordIpc(): void {
  installDisplayMediaHandler()
  ipcMain.handle(IPC.recordSources, async (): Promise<Result<CaptureSource[]>> => {
    try {
      return { ok: true, value: await captureSources() }
    } catch (e) {
      return { ok: false, error: `Could not list screens: ${errMsg(e)}` }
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
  ipcMain.handle(IPC.recordFinish, async (_e, id: unknown): Promise<Result<string>> => {
    try {
      return { ok: true, value: await finishTake(id) }
    } catch (e) {
      return { ok: false, error: `Saving the recording failed: ${errMsg(e)}` }
    }
  })
  ipcMain.handle(IPC.recordCancel, (_e, id: unknown) => cancelTake(id))
}
