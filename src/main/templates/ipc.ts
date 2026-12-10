/** IPC for edit templates (save a finished edit, reuse it with new clips). */
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { readTemplatePack, TEMPLATE_PACK_EXT, writeTemplatePack } from './templatePack'
import { EDIT_TEMPLATE_EXT } from './editTemplateStore'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC, type Result } from '../../shared/ipc'
import { parseEditTemplate, type EditTemplate } from '../../core/templates/editTemplates'
import { createId } from '../../core/model/ids'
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

const PRESETS_EXT = 'clpresets'

/** Import .cltemplatepack (media unpacked into the templates folder) and plain .cltemplate files. */
export async function importTemplateFiles(s: EditTemplateStore, paths: readonly string[]): Promise<{ imported: EditTemplate[]; failed: string[] }> {
  const imported: EditTemplate[] = []
  const failed: string[] = []
  const ids = new Set((await s.list()).map((t) => t.id))
  for (const p of paths.slice(0, 100)) {
    try {
      let tpl: EditTemplate | null
      if (p.toLowerCase().endsWith(`.${TEMPLATE_PACK_EXT}`)) tpl = await readTemplatePack(p, join(s.dir, 'Media'), (id) => ids.has(id))
      else {
        if ((await stat(p)).size > 20 * 1024 * 1024) throw new Error('too large')
        tpl = parseEditTemplate(JSON.parse(await readFile(p, 'utf8')))
        if (tpl && ids.has(tpl.id)) tpl = { ...tpl, id: createId('etp') }
      }
      if (!tpl) throw new Error('not a template')
      const { order: _drop, ...rest } = tpl
      const saved = await withMediaAccess(await s.save(rest))
      ids.add(saved.id)
      imported.push(saved)
    } catch {
      failed.push(basename(p))
    }
  }
  return { imported, failed }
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
  ipcMain.handle(IPC.editTemplatesExport, async (e, id: unknown) => {
    try {
      if (typeof id !== 'string') throw new Error('Invalid template')
      const tpl = await store().get(id)
      if (!tpl) throw new Error('Template not found')
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.SaveDialogOptions = { title: 'Export template', defaultPath: `${tpl.name.replace(/[\\/:*?"<>|]/g, '_')}.${TEMPLATE_PACK_EXT}`, filters: [{ name: 'CreatorLand template', extensions: [TEMPLATE_PACK_EXT] }] }
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return ok(null)
      const path = extname(r.filePath) ? r.filePath : `${r.filePath}.${TEMPLATE_PACK_EXT}`
      return ok({ path, ...(await writeTemplatePack(path, tpl)) })
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.editTemplatesImport, async (e) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.OpenDialogOptions = { title: 'Import templates', properties: ['openFile', 'multiSelections'], filters: [{ name: 'CreatorLand templates', extensions: [TEMPLATE_PACK_EXT, EDIT_TEMPLATE_EXT] }] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths.length) return ok(null)
      return ok(await importTemplateFiles(store(), r.filePaths))
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.presetsFileSave, async (e, json: unknown, name: unknown) => {
    try {
      if (typeof json !== 'string' || json.length > 20 * 1024 * 1024) throw new Error('Nothing to export')
      const win = BrowserWindow.fromWebContents(e.sender)
      const base = typeof name === 'string' && name.trim() ? name.trim().replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) : 'CreatorLand presets'
      const opts: Electron.SaveDialogOptions = { title: 'Export presets', defaultPath: `${base}.${PRESETS_EXT}`, filters: [{ name: 'CreatorLand presets', extensions: [PRESETS_EXT] }] }
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return ok(null)
      const path = extname(r.filePath) ? r.filePath : `${r.filePath}.${PRESETS_EXT}`
      await writeFile(path, json, 'utf8')
      return ok(path)
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.presetsFileOpen, async (e) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.OpenDialogOptions = { title: 'Import presets', properties: ['openFile'], filters: [{ name: 'CreatorLand presets', extensions: [PRESETS_EXT, 'json'] }] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      const path = r.canceled ? null : r.filePaths[0]
      if (!path) return ok(null)
      if ((await stat(path)).size > 20 * 1024 * 1024) throw new Error('That file is too large')
      return ok({ name: basename(path), text: await readFile(path, 'utf8') })
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.editTemplatesReveal, async () => {
    const s = store()
    await mkdir(s.dir, { recursive: true })
    await shell.openPath(s.dir)
  })
}
