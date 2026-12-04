/** IPC for decoded audio (preview playback + export mixing). See media/audioPcm.ts. */
import { ipcMain } from 'electron'
import { IPC, type PcmInfo, type Result } from '../../shared/ipc'
import { isAllowed } from '../media/pathPolicy'
import { ensurePcm, readPcm } from '../media/audioPcm'

export function registerAudioIpc(): void {
  ipcMain.handle(IPC.audioPcmInfo, async (_e, path: unknown): Promise<Result<PcmInfo>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: (await ensurePcm(path)).info }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(IPC.audioPcmRead, async (_e, path: unknown, start: unknown, count: unknown): Promise<Uint8Array> => {
    if (typeof path !== 'string' || !isAllowed(path)) throw new Error('File has not been imported')
    return readPcm(path, Number(start), Number(count))
  })
}
