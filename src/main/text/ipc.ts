/** IPC for text & graphics: installed fonts, saved templates, SRT files. */
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { IPC, type Result, type SubtitleFile } from '../../shared/ipc'
import { listFontFamilies } from './fonts'
import { importUserFont, listUserFonts, readUserFont } from './userFonts'
import { libraryRoot } from '../library/library'
import { TemplateStore } from './templateStore'
import { TextStyleStore } from './styleStore'

const CAPTION_FORMATS: Record<string, { name: string }> = {
  srt: { name: 'SubRip subtitles' },
  vtt: { name: 'WebVTT subtitles' },
  txt: { name: 'Plain text' }
}

function captionFormat(f: unknown): 'srt' | 'vtt' | 'txt' {
  return f === 'vtt' || f === 'txt' ? f : 'srt'
}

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

  const userFontDir = () => join(libraryRoot(), 'Fonts')
  ipcMain.handle(IPC.textListFonts, async () => {
    let installed: string[] = []
    try {
      installed = await listFontFamilies()
    } catch {
      installed = []
    }
    const user = (await listUserFonts(userFontDir()).catch(() => [])).map((f) => f.family)
    if (!user.length) return installed
    return [...new Set([...installed, ...user])].sort((a, b) => a.localeCompare(b))
  })
  ipcMain.handle(IPC.textUserFonts, () => listUserFonts(userFontDir()).catch(() => []))
  ipcMain.handle(IPC.textReadUserFont, async (_e, file: unknown) => {
    try {
      return { ok: true, value: await readUserFont(userFontDir(), file as string) }
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.textImportFont, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { title: 'Import Fonts', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths.length) return { ok: true, value: null }
    const out = []
    const errors: string[] = []
    for (const p of r.filePaths.slice(0, 200)) {
      try {
        out.push(...(await importUserFont(userFontDir(), p)))
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
    if (!out.length) return { ok: false, error: errors[0] ?? 'No fonts imported' }
    return { ok: true, value: out }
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

  const styles = TextStyleStore.inDir(app.getPath('userData'))
  ipcMain.handle(IPC.textStylesList, () => styles.list())
  ipcMain.handle(IPC.textStylesSave, async (_e, s: unknown) => {
    try {
      return { ok: true, value: await styles.save(s) }
    } catch (err) {
      return fail(err)
    }
  })
  ipcMain.handle(IPC.textStylesDelete, (_e, id: unknown) => styles.remove(id))

  ipcMain.handle(IPC.subtitlesWriteSidecar, async (_e, videoPath: unknown, format: unknown, content: unknown): Promise<Result<string>> => {
    if (typeof videoPath !== 'string' || !isAbsolute(videoPath)) return { ok: false, error: 'Invalid export path' }
    if (typeof content !== 'string' || content.length > MAX_SRT_BYTES) return { ok: false, error: 'Invalid caption content' }
    const fmt = captionFormat(format)
    const dir = dirname(videoPath)
    const path = join(dir, `${basename(videoPath, extname(videoPath))}.${fmt}`)
    try {
      if (!(await stat(dir)).isDirectory()) return { ok: false, error: 'Export folder not found' }
      await writeFile(path, content, 'utf8')
      return { ok: true, value: path }
    } catch (err) {
      return fail(err)
    }
  })

  ipcMain.handle(IPC.subtitlesOpen, async (e): Promise<Result<SubtitleFile | null>> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { title: 'Import Subtitles', properties: ['openFile'], filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa', 'lrc', 'txt'] }] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return { ok: true, value: null }
    const path = r.filePaths[0]
    try {
      const st = await stat(path)
      if (!st.isFile()) return { ok: false, error: 'Not a file' }
      if (st.size > MAX_SRT_BYTES) return { ok: false, error: 'Subtitle file is too large (max 10 MB)' }
      return { ok: true, value: { name: basename(path, extname(path)), ext: extname(path).slice(1).toLowerCase(), content: decodeSubtitleBytes(await readFile(path)) } }
    } catch (err) {
      return fail(err)
    }
  })

  ipcMain.handle(IPC.subtitlesSave, async (e, content: unknown, suggestedName: unknown, format: unknown): Promise<Result<string | null>> => {
    const fmt = captionFormat(format)
    if (typeof content !== 'string' || content.length > MAX_SRT_BYTES) return { ok: false, error: 'Invalid subtitle content' }
    const name = (typeof suggestedName === 'string' ? suggestedName : 'Subtitles').replace(/[/\\:*?"<>|]/g, '_').slice(0, 120) || 'Subtitles'
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.SaveDialogOptions = {
      title: 'Export Subtitles',
      defaultPath: `${name}.${fmt}`,
      filters: [{ name: CAPTION_FORMATS[fmt].name, extensions: [fmt] }]
    }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return { ok: true, value: null }
    const path = extname(r.filePath).toLowerCase() === `.${fmt}` ? r.filePath : `${r.filePath}.${fmt}`
    try {
      await writeFile(path, content, 'utf8')
      return { ok: true, value: path }
    } catch (err) {
      return fail(err)
    }
  })
}
