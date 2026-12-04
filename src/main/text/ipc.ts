/** IPC for text & graphics: installed fonts, saved templates, SRT files. */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { IPC, type Result, type SubtitleFile } from '../../shared/ipc'
import { listFontFamilies } from './fonts'
import { TemplateStore } from './templateStore'

const MAX_SRT_BYTES = 10 * 1024 * 1024

/** Decode subtitle bytes: UTF-8 (with/without BOM), UTF-16 with BOM, else Windows-1252. */
export function decodeSubtitleBytes(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le')
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const le = Buffer.alloc(buf.length - 2)
    for (let i = 2; i + 1 < buf.length; i += 2) {
      le[i - 2] = buf[i + 1]
      le[i - 1] = buf[i]
    }
    return le.toString('utf16le')
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('windows-1252').decode(buf)
  }
}

const fail = (err: unknown): { ok: false; error: string } => ({ ok: false, error: err instanceof Error ? err.message : String(err) })

export function registerTextIpc(): void {
  const store = TemplateStore.inDir(app.getPath('userData'))

  ipcMain.handle(IPC.textListFonts, async () => {
    try {
      return await listFontFamilies()
    } catch {
      return []
    }
  })

  ipcMain.handle(IPC.textTemplatesList, () => store.list())
  ipcMain.handle(IPC.textTemplatesSave, async (_e, tpl: unknown) => {
    try {
      return { ok: true, value: await store.save(tpl) }
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.textTemplatesDelete, (_e, id: unknown) => store.remove(id))

  ipcMain.handle(IPC.subtitlesOpen, async (e): Promise<Result<SubtitleFile | null>> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { title: 'Import Subtitles', properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return { ok: true, value: null }
    const path = r.filePaths[0]
    try {
      const st = await stat(path)
      if (!st.isFile()) return { ok: false, error: 'Not a file' }
      if (st.size > MAX_SRT_BYTES) return { ok: false, error: 'Subtitle file is too large (max 10 MB)' }
      return { ok: true, value: { name: basename(path, extname(path)), content: decodeSubtitleBytes(await readFile(path)) } }
    } catch (err) {
      return fail(err)
    }
  })

  ipcMain.handle(IPC.subtitlesSave, async (e, content: unknown, suggestedName: unknown): Promise<Result<string | null>> => {
    if (typeof content !== 'string' || content.length > MAX_SRT_BYTES) return { ok: false, error: 'Invalid subtitle content' }
    const name = (typeof suggestedName === 'string' ? suggestedName : 'Subtitles').replace(/[/\\:*?"<>|]/g, '_').slice(0, 120) || 'Subtitles'
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.SaveDialogOptions = {
      title: 'Export Subtitles',
      defaultPath: `${name}.srt`,
      filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }]
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return { ok: true, value: null }
    const path = extname(r.filePath).toLowerCase() === '.srt' ? r.filePath : `${r.filePath}.srt`
    try {
      await writeFile(path, content, 'utf8')
      return { ok: true, value: path }
    } catch (err) {
      return fail(err)
    }
  })
}
