/**
 * IPC for the media library: posters, thumbnail strips, waveforms, background
 * proxy/conversion jobs, missing-file checks and relinking. Every path coming
 * from the renderer must already be allowlisted (user-chosen) or be inside the
 * app cache (generated files).
 */
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { basename } from 'node:path'
import { IPC, type CacheCategory, type CacheClearResult, type FileCheckStatus, type MediaJob, type MediaJobKind, type RelinkMatch, type Result, type ThumbnailStripResult, type WaveformResult } from '../../shared/ipc'
import { ALL_MEDIA_EXTENSIONS, mediaKindForPath, mediaUrl } from '../../shared/mediaFormats'
import { allowGeneratedRoot, allowPath, isAllowed, registerPaths, validateMediaPath } from '../media/pathPolicy'
import { poster, thumbnailStrip, waveform } from '../media/derived'
import { MediaJobQueue } from '../media/jobs'
import { checkFile, findInFolder } from '../media/relink'
import { cacheDir } from '../services/appPaths'
import { forgetPcmCache } from '../media/audioPcm'
import { cacheStats, clearCache, isCacheCategory } from '../media/cacheAdmin'
import { exportManager } from './export'
import { renderCacheManager } from '../render/ipc'

function requireAllowed(p: unknown, what = 'File'): string {
  if (typeof p !== 'string' || !isAllowed(p)) throw new Error(`${what} has not been imported`)
  return p
}

function optionalDecodePath(opts: unknown): string | undefined {
  const d = (opts as { decodePath?: unknown } | undefined)?.decodePath
  return d === undefined ? undefined : requireAllowed(d, 'Converted file')
}

let queue: MediaJobQueue | null = null

export function mediaJobQueue(): MediaJobQueue {
  if (!queue) {
    queue = new MediaJobQueue((job) => {
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.mediaJob, job)
    })
  }
  return queue
}

export function registerMediaLibraryIpc(): void {
  allowGeneratedRoot(cacheDir())

  ipcMain.handle(IPC.mediaPoster, async (_e, path: unknown, opts: unknown): Promise<string> => {
    const p = requireAllowed(path)
    const height = Number((opts as { height?: unknown } | undefined)?.height) || undefined
    return mediaUrl(await poster(p, { height, decodePath: optionalDecodePath(opts) }))
  })

  ipcMain.handle(IPC.mediaThumbnails, async (_e, path: unknown, opts: unknown): Promise<ThumbnailStripResult> => {
    const p = requireAllowed(path)
    const o = (opts ?? {}) as { intervalSec?: unknown; height?: unknown }
    const strip = await thumbnailStrip(p, { intervalSec: Number(o.intervalSec) || 1, height: Number(o.height) || 60, decodePath: optionalDecodePath(opts) })
    return { intervalSec: strip.intervalSec, urls: strip.files.map(mediaUrl) }
  })

  ipcMain.handle(IPC.mediaWaveform, async (_e, path: unknown, opts: unknown): Promise<WaveformResult> => {
    return waveform(requireAllowed(path), { decodePath: optionalDecodePath(opts) })
  })

  ipcMain.handle(IPC.mediaStartJob, async (_e, kind: unknown, path: unknown, opts: unknown): Promise<Result<MediaJob>> => {
    try {
      if (kind !== 'proxy' && kind !== 'convert' && kind !== 'reverse' && kind !== 'derived') throw new Error('Unknown job kind')
      const p = requireAllowed(path)
      const o = opts as { videoPlayable?: unknown; derived?: unknown; proxyHeight?: unknown; intra?: unknown } | undefined
      const job = await mediaJobQueue().start(kind as MediaJobKind, p, { videoPlayable: o?.videoPlayable === true, proxyHeight: typeof o?.proxyHeight === 'number' ? o.proxyHeight : undefined, intra: kind === 'proxy' && o?.intra === true, ...(kind === 'derived' ? { derived: o?.derived as never } : {}) })
      return { ok: true, value: job }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle(IPC.mediaCancelJob, (_e, id: unknown) => (typeof id === 'string' ? mediaJobQueue().cancel(id) : false))

  ipcMain.handle(IPC.mediaCheckFiles, async (_e, files: unknown): Promise<FileCheckStatus[]> => {
    if (!Array.isArray(files)) return []
    const out: FileCheckStatus[] = []
    for (const f of files.slice(0, 20_000)) {
      const path = (f as { path?: unknown })?.path
      const size = (f as { fileSize?: unknown })?.fileSize
      if (typeof path !== 'string' || !mediaKindForPath(path)) {
        out.push('missing')
        continue
      }
      try {
        const ok = await validateMediaPath(path)
        const status = await checkFile(ok, typeof size === 'number' ? size : undefined)
        if (status !== 'missing') allowPath(ok)
        out.push(status)
      } catch {
        out.push('missing')
      }
    }
    return out
  })

  ipcMain.handle(IPC.mediaRelinkFile, async (e, name: unknown): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = {
      title: typeof name === 'string' ? `Locate “${basename(name)}”` : 'Locate media',
      message: typeof name === 'string' ? `Choose the file to use for “${basename(name)}”` : undefined,
      properties: ['openFile'],
      filters: [{ name: 'Media', extensions: [...ALL_MEDIA_EXTENSIONS] }]
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    const [ok] = await registerPaths([r.filePaths[0]])
    return ok ?? null
  })

  ipcMain.handle(IPC.mediaRelinkSearch, async (e, files: unknown): Promise<RelinkMatch[]> => {
    if (!Array.isArray(files) || !files.length) return []
    const wanted = files
      .slice(0, 5000)
      .filter((f) => typeof f?.id === 'string' && typeof f?.name === 'string')
      .map((f) => ({ id: f.id as string, name: f.name as string, fileSize: typeof f.fileSize === 'number' ? (f.fileSize as number) : undefined }))
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { title: 'Choose a folder to search for missing media', properties: ['openDirectory'] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return []
    const found = await findInFolder(r.filePaths[0], wanted)
    const registered = new Set(await registerPaths(found.map((f) => f.path)))
    return found.filter((f) => registered.has(f.path))
  })

  ipcMain.handle(IPC.cacheStats, () => cacheStats())

  ipcMain.handle(IPC.cacheClear, async (_e, categories: unknown): Promise<Result<CacheClearResult>> => {
    try {
      if (!Array.isArray(categories) || !categories.every(isCacheCategory)) throw new Error('Unknown cache category')
      const r = await clearCache(categories as CacheCategory[], {
        busy: (c) => {
          if (c === 'proxies' || c === 'converted' || c === 'derived') {
            const kind = c === 'proxies' ? 'proxy' : c === 'derived' ? 'derived' : 'convert'
            if (mediaJobQueue().list().some((j) => j.kind === kind && (j.state === 'queued' || j.state === 'running'))) return 'a media job is running'
          }
          if (c === 'export' && exportManager().list().jobs.length) return 'an export is running'
          if (c === 'render' && (renderCacheManager().busy() || exportManager().list().jobs.length)) return 'a render or export is running'
          return null
        }
      })
      if (categories.includes('audio')) forgetPcmCache()
      return { ok: true, value: r }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle(IPC.mediaReveal, (_e, path: unknown) => {
    if (typeof path === 'string' && isAllowed(path)) shell.showItemInFolder(path)
  })
}
