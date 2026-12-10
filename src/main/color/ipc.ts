/** IPC for saved colour presets (My presets). */
import { app, ipcMain } from 'electron'
import { IPC, type Result } from '../../shared/ipc'
import type { ColorPreset } from '../../core/effects/colorPresets'
import { ColorPresetStore } from './presetStore'

const fail = (err: unknown): { ok: false; error: string } => ({ ok: false, error: err instanceof Error ? err.message : String(err) })

export function registerColorIpc(): void {
  const store = ColorPresetStore.inDir(app.getPath('userData'))
  ipcMain.handle(IPC.colorPresetsList, () => store.list())
  ipcMain.handle(IPC.colorPresetsSave, async (_e, p: unknown): Promise<Result<ColorPreset>> => {
    try {
      return { ok: true, value: await store.save(p) }
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.colorPresetsRename, async (_e, id: unknown, name: unknown): Promise<Result<ColorPreset>> => {
    try {
      return { ok: true, value: await store.rename(id, name) }
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.colorPresetsDelete, (_e, id: unknown) => store.remove(id))
}
