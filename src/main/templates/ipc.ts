/** IPC for edit templates (save a finished edit, reuse it with new clips). */
import { ipcMain, shell } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC, type Result } from '../../shared/ipc'
import type { EditTemplate } from '../../core/templates/editTemplates'
import { registerPaths } from '../media/pathPolicy'
import { projectsRoot } from '../services/appPaths'
import { EditTemplateStore } from './editTemplateStore'

export const editTemplatesDir = (): string => join(projectsRoot(), 'Templates', 'Edit Templates')

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (err: unknown): Result<never> => ({ ok: false, error: err instanceof Error ? err.message : String(err) })

/**
 * Let the renderer read a template's sample footage and kept media (the user
 * saved these files from their own projects); files that are gone are flagged
 * `missing` so the editor shows them as offline instead of failing.
 */
async function withMediaAccess(t: EditTemplate): Promise<EditTemplate> {
  const media = Object.values(t.project.media)
  const found = new Set(await registerPaths(media.map((m) => m.path)))
  for (const m of media) {
    if (found.has(m.path)) delete m.missing
    else m.missing = true
  }
  return t
}

export function registerEditTemplateIpc(): void {
  const store = () => new EditTemplateStore(editTemplatesDir())

  ipcMain.handle(IPC.editTemplatesList, async () => {
    try {
      return ok(await Promise.all((await store().list()).map(withMediaAccess)))
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.editTemplatesSave, async (_e, t: unknown) => {
    try {
      return ok(await withMediaAccess(await store().save(t)))
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.editTemplatesRename, async (_e, id: unknown, name: unknown) => {
    try {
      return ok(await withMediaAccess(await store().rename(id, name)))
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.editTemplatesDelete, async (_e, id: unknown) => {
    try {
      return await store().remove(id)
    } catch {
      return false
    }
  })
  ipcMain.handle(IPC.editTemplatesReveal, async () => {
    const s = store()
    await mkdir(s.dir, { recursive: true })
    await shell.openPath(s.dir)
  })
}
