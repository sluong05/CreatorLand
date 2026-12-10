/** IPC for decoded audio (preview playback + export mixing), analysis and recordings. See media/audioPcm.ts, media/audioTools.ts. */
import { ipcMain, systemPreferences } from 'electron'
import { IPC, type LoudnessResult, type MicAccess, type PcmInfo, type Result } from '../../shared/ipc'
import { isAllowed } from '../media/pathPolicy'
import { ensurePcm, normalizeProcessing, readPcm } from '../media/audioPcm'
import { analyzeLoudness, detectSpeech, extractAudio, saveRecording } from '../media/audioTools'

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err))

export function registerAudioIpc(): void {
  ipcMain.handle(IPC.audioPcmInfo, async (_e, path: unknown, proc: unknown): Promise<Result<PcmInfo>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: (await ensurePcm(path, normalizeProcessing(proc))).info }
    } catch (err) {
      return { ok: false, error: errMsg(err) }
    }
  })

  ipcMain.handle(IPC.audioPcmRead, async (_e, path: unknown, start: unknown, count: unknown, proc: unknown): Promise<Uint8Array> => {
    if (typeof path !== 'string' || !isAllowed(path)) throw new Error('File has not been imported')
    return readPcm(path, Number(start), Number(count), normalizeProcessing(proc))
  })

  ipcMain.handle(IPC.audioAnalyze, async (_e, path: unknown, fromUs: unknown, toUs: unknown, proc: unknown): Promise<Result<LoudnessResult>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: await analyzeLoudness(path, Number(fromUs), Number(toUs), normalizeProcessing(proc)) }
    } catch (err) {
      return { ok: false, error: errMsg(err) }
    }
  })

  ipcMain.handle(IPC.audioSpeech, async (_e, path: unknown): Promise<Result<number[]>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: await detectSpeech(path) }
    } catch (err) {
      return { ok: false, error: errMsg(err) }
    }
  })

  ipcMain.handle(IPC.audioSaveRecording, async (_e, bytes: unknown, mimeType: unknown): Promise<Result<string>> => {
    try {
      if (!(bytes instanceof Uint8Array)) throw new Error('Invalid recording data')
      return { ok: true, value: await saveRecording(bytes, typeof mimeType === 'string' ? mimeType : '') }
    } catch (err) {
      return { ok: false, error: errMsg(err) }
    }
  })

  ipcMain.handle(IPC.audioExtract, async (_e, path: unknown): Promise<Result<string>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      return { ok: true, value: await extractAudio(path) }
    } catch (err) {
      return { ok: false, error: errMsg(err) }
    }
  })

  ipcMain.handle(IPC.audioMicAccess, async (): Promise<MicAccess> => {
    if (process.platform !== 'darwin') return 'granted'
    const status = systemPreferences.getMediaAccessStatus('microphone')
    if (status === 'granted' || status === 'denied' || status === 'restricted') return status
    return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied'
  })
}
