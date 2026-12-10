/** IPC for speech-driven cuts (audio levels) and scene detection. See shared/smartCut.ts. */
import { ipcMain } from 'electron'
import type { Result } from '../../shared/ipc'
import { SMART_CUT_IPC, type SceneScoreDto } from '../../shared/smartCut'
import { isAllowed } from './pathPolicy'
import { speechLevels } from './audioTools'
import { detectScenes, type SceneControl } from './scenes'

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err))
const running = new Map<string, SceneControl>()

export function registerSmartCutIpc(): void {
  ipcMain.handle(SMART_CUT_IPC.levels, async (_e, path: unknown): Promise<Result<number[]>> => {
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    try {
      const levels = await speechLevels(path)
      return { ok: true, value: levels.map((l) => (Number.isFinite(l) ? Math.round(l * 10) / 10 : -120)) }
    } catch (err) {
      return { ok: false, error: errMsg(err) }
    }
  })

  ipcMain.handle(SMART_CUT_IPC.scenes, async (e, req: unknown): Promise<Result<SceneScoreDto[]>> => {
    const r = (req ?? {}) as Record<string, unknown>
    const { requestId, path, start, duration } = r
    if (typeof requestId !== 'string' || !requestId || requestId.length > 100) return { ok: false, error: 'Invalid request' }
    if (typeof path !== 'string' || !isAllowed(path)) return { ok: false, error: 'File has not been imported' }
    if (typeof start !== 'number' || typeof duration !== 'number' || !Number.isFinite(start) || !Number.isFinite(duration) || start < 0 || duration <= 0 || duration > 48 * 3600e6) {
      return { ok: false, error: 'Invalid range' }
    }
    if (running.has(requestId)) return { ok: false, error: 'Already running' }
    const ctl: SceneControl = { cancelled: false }
    running.set(requestId, ctl)
    try {
      const value = await detectScenes(path, start, duration, (progress) => {
        if (!e.sender.isDestroyed()) e.sender.send(SMART_CUT_IPC.sceneProgress, { requestId, progress })
      }, ctl)
      return { ok: true, value }
    } catch (err) {
      return { ok: false, error: ctl.cancelled ? 'Cancelled' : errMsg(err) }
    } finally {
      running.delete(requestId)
    }
  })

  ipcMain.handle(SMART_CUT_IPC.cancelScenes, (_e, requestId: unknown): boolean => {
    const ctl = typeof requestId === 'string' ? running.get(requestId) : undefined
    if (!ctl) return false
    ctl.cancelled = true
    ctl.kill?.()
    return true
  })
}
