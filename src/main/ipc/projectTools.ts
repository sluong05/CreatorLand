/**
 * Stream 2F main-process handlers (shared/projectTools.ts): project cover
 * images, version history, the projects folder setting, folder import and
 * copying imported media into the project folder.
 */
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, join, normalize, sep } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import type { Project } from '../../core/model/types'
import { mediaKindForPath } from '../../shared/mediaFormats'
import type { OpenedProject, Result } from '../../shared/ipc'
import { PROJECT_TOOLS_IPC, type FolderImport, type ProjectsLocation } from '../../shared/projectTools'
import { registerPaths } from '../media/pathPolicy'
import { ProjectLocations } from '../persistence/locations'
import { resolveMedia, safeFileName, withNewIdentity } from '../persistence/projectFiles'
import { DEFAULT_VERSION_POLICY, VersionStore } from '../persistence/versions'
import { projectsRoot, stateDir } from '../services/appPaths'

let locations: ProjectLocations | null = null
let versions: VersionStore | null = null

export function projectLocations(): ProjectLocations {
  locations ??= new ProjectLocations(join(stateDir('.'), 'locations.json'), () => join(projectsRoot(), 'Projects'))
  return locations
}

/** Version history store; snapshot interval overridable for tests (CREATORLAND_VERSION_INTERVAL_MS). */
export function versionStore(): VersionStore {
  const env = Number(process.env.CREATORLAND_VERSION_INTERVAL_MS)
  versions ??= new VersionStore(stateDir('Versions'), { keep: DEFAULT_VERSION_POLICY.keep, intervalMs: Number.isFinite(env) && env >= 0 && process.env.CREATORLAND_VERSION_INTERVAL_MS ? env : DEFAULT_VERSION_POLICY.intervalMs })
  return versions
}

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
export const coversDir = (): string => stateDir('Covers')
export const coverFileFor = (projectId: string): string => join(coversDir(), `${safeId(projectId)}.jpg`)

/** A cover path main itself wrote (the only covers an export may embed). */
export function isCoverPath(p: unknown): p is string {
  return typeof p === 'string' && normalize(dirname(p)) === normalize(coversDir()) && /^[a-zA-Z0-9_-]+\.jpg$/.test(basename(p)) && existsSync(p)
}

const JPEG = [0xff, 0xd8, 0xff]
const PNG = [0x89, 0x50, 0x4e, 0x47]
const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v)

function location(): ProjectsLocation {
  const l = projectLocations()
  const custom = l.custom()
  const dir = l.projectsDir()
  return { projectsDir: dir, defaultDir: join(projectsRoot(), 'Projects'), custom: !!custom, unavailable: !!custom && normalize(custom) !== normalize(dir) }
}

const MAX_DEPTH = 8
const MAX_FILES = 5000

/**
 * Walk dropped/chosen paths: folders recursively (hidden entries skipped, depth ≤ 8),
 * keeping only files CreatorLand can import. Each file carries its folder chain
 * starting with the dropped folder's own name.
 */
export async function walkMedia(paths: string[]): Promise<{ files: { path: string; folders: string[] }[]; skipped: number }> {
  const files: { path: string; folders: string[] }[] = []
  let skipped = 0
  const visit = async (p: string, folders: string[], depth: number): Promise<void> => {
    if (files.length >= MAX_FILES) return
    const st = await stat(p).catch(() => null)
    if (!st) {
      skipped++
      return
    }
    if (st.isDirectory()) {
      if (depth > MAX_DEPTH) return
      const entries = (await readdir(p).catch(() => [] as string[])).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      for (const e of entries) {
        if (e.startsWith('.')) {
          skipped++
          continue
        }
        await visit(join(p, e), [...folders, basename(p)], depth + 1)
      }
      return
    }
    if (st.isFile() && mediaKindForPath(p)) files.push({ path: p, folders })
    else skipped++
  }
  for (const p of paths) {
    if (typeof p !== 'string' || !p) continue
    const st = await stat(p).catch(() => null)
    // A dropped folder's own name is the first library folder; loose files go to the current folder.
    if (st?.isDirectory()) await visit(p, [], 0)
    else if (st?.isFile()) {
      if (mediaKindForPath(p)) files.push({ path: p, folders: [] })
      else skipped++
    } else skipped++
  }
  return { files, skipped }
}

async function registered(walk: { files: { path: string; folders: string[] }[]; skipped: number }): Promise<FolderImport> {
  const ok = new Set(await registerPaths(walk.files.map((f) => f.path)))
  const files = walk.files.map((f) => ({ ...f, path: normalize(f.path) })).filter((f) => ok.has(f.path))
  return { files, skipped: walk.skipped + (walk.files.length - files.length) }
}

/** Where "copy imported media into the project" puts files. */
export function projectMediaDir(projectsDir: string, projectId: string, projectName: string): string {
  return join(projectsDir, 'Media', `${safeFileName(projectName || 'Project')} (${safeId(projectId).slice(-6)})`)
}

/** Copy originals into `dir` (names de-duplicated; a file already there with the same size is reused). */
export async function copyMediaInto(paths: string[], dir: string): Promise<Record<string, string>> {
  await mkdir(dir, { recursive: true })
  const out: Record<string, string> = {}
  for (const src of paths) {
    const from = normalize(src)
    if (from.startsWith(normalize(dir) + sep)) {
      out[from] = from
      continue
    }
    const size = (await stat(from)).size
    const ext = extname(from)
    const stem = safeFileName(basename(from, ext))
    let dest = ''
    for (let n = 1; ; n++) {
      const cand = join(dir, `${n === 1 ? stem : `${stem} ${n}`}${ext}`)
      const st = await stat(cand).catch(() => null)
      if (!st) {
        await copyFile(from, cand)
        dest = cand
        break
      }
      if (st.size === size) {
        dest = cand
        break
      }
    }
    out[from] = dest
  }
  return out
}

const wrap = <T>(fn: () => Promise<T>): Promise<Result<T>> =>
  fn().then(
    (value) => ({ ok: true as const, value }),
    (err) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) })
  )

export function registerProjectToolsIpc(): void {
  ipcMain.handle(PROJECT_TOOLS_IPC.writeCover, (_e, id: unknown, jpeg: unknown) =>
    wrap(async () => {
      if (typeof id !== 'string' || !id) throw new Error('Invalid project id')
      const file = coverFileFor(id)
      if (jpeg === null) {
        await rm(file, { force: true })
        return null
      }
      if (!(jpeg instanceof Uint8Array) || jpeg.byteLength > 20 * 1024 * 1024 || !startsWith(jpeg, JPEG)) throw new Error('Invalid cover image')
      await writeFile(`${file}.tmp`, jpeg)
      await rename(`${file}.tmp`, file)
      return file
    })
  )

  ipcMain.handle(PROJECT_TOOLS_IPC.saveCoverImage, (e, bytes: unknown, name: unknown, ext: unknown) =>
    wrap(async () => {
      const x = ext === 'png' ? 'png' : 'jpg'
      if (!(bytes instanceof Uint8Array) || bytes.byteLength > 50 * 1024 * 1024 || !startsWith(bytes, x === 'png' ? PNG : JPEG)) throw new Error('Invalid image')
      const base = (typeof name === 'string' ? name : 'Cover').replace(/[\\/:*?"<>|\0]/g, '_').slice(0, 200) || 'Cover'
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.SaveDialogOptions = {
        title: 'Save Cover Image',
        defaultPath: join(app.getPath('pictures'), `${base}.${x}`),
        filters: [{ name: x === 'png' ? 'PNG image' : 'JPEG image', extensions: [x] }],
        properties: ['createDirectory', 'showOverwriteConfirmation']
      }
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (r.canceled || !r.filePath) return null
      let p = r.filePath
      if (!p.toLowerCase().endsWith(`.${x}`)) p += `.${x}`
      await writeFile(p, bytes)
      return p
    })
  )

  ipcMain.handle(PROJECT_TOOLS_IPC.versions, (_e, id: unknown) =>
    wrap(async () => {
      if (typeof id !== 'string') throw new Error('Invalid project id')
      return versionStore().list(id)
    })
  )

  ipcMain.handle(PROJECT_TOOLS_IPC.restoreVersion, (_e, id: unknown, versionId: unknown) =>
    wrap(async (): Promise<OpenedProject> => {
      if (typeof id !== 'string' || typeof versionId !== 'string') throw new Error('Invalid version')
      const v: Project = await versionStore().read(id, versionId)
      const when = new Date(Number(versionId))
      const label = `${when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
      const copy = withNewIdentity(v, `${v.name} (version ${label})`)
      const res = await resolveMedia(copy, projectLocations().projectsDir())
      await registerPaths(Object.values(copy.media).filter((m) => !m.missing).map((m) => m.path))
      return { project: copy, path: null, ...res }
    })
  )

  ipcMain.handle(PROJECT_TOOLS_IPC.setVersionPolicy, (_e, p: unknown) => {
    const v = p as { keep?: unknown; intervalMin?: unknown } | null
    const s = versionStore()
    const keep = Number(v?.keep)
    const min = Number(v?.intervalMin)
    if (Number.isFinite(keep)) s.policy.keep = Math.min(200, Math.max(1, Math.round(keep)))
    // Tests pin the interval with CREATORLAND_VERSION_INTERVAL_MS.
    if (Number.isFinite(min) && !process.env.CREATORLAND_VERSION_INTERVAL_MS) s.policy.intervalMs = Math.min(1440, Math.max(1, min)) * 60_000
  })

  ipcMain.handle(PROJECT_TOOLS_IPC.location, () => wrap(async () => location()))
  ipcMain.handle(PROJECT_TOOLS_IPC.chooseLocation, (e) =>
    wrap(async () => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const opts: Electron.OpenDialogOptions = { title: 'Choose where to save projects', defaultPath: projectLocations().projectsDir(), properties: ['openDirectory', 'createDirectory'] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled || !r.filePaths[0]) return null
      projectLocations().set(r.filePaths[0])
      return location()
    })
  )
  ipcMain.handle(PROJECT_TOOLS_IPC.resetLocation, () =>
    wrap(async () => {
      projectLocations().set(null)
      return location()
    })
  )

  ipcMain.handle(PROJECT_TOOLS_IPC.openMediaFolder, async (e): Promise<FolderImport | null> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { title: 'Import Folder', properties: ['openDirectory', 'multiSelections'] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths.length) return null
    return registered(await walkMedia(r.filePaths))
  })
  ipcMain.handle(PROJECT_TOOLS_IPC.expandFolders, async (_e, paths: unknown): Promise<FolderImport> => {
    if (!Array.isArray(paths)) return { files: [], skipped: 0 }
    return registered(await walkMedia(paths.filter((p): p is string => typeof p === 'string').slice(0, 500)))
  })

  ipcMain.handle(PROJECT_TOOLS_IPC.copyIntoProject, (_e, paths: unknown, id: unknown, name: unknown) =>
    wrap(async () => {
      if (!Array.isArray(paths) || typeof id !== 'string') throw new Error('Invalid request')
      // Only files the user already imported (allowlisted) can be copied.
      const ok = await registerPaths(paths)
      const dir = projectMediaDir(projectLocations().projectsDir(), id, typeof name === 'string' ? name : 'Project')
      const map = await copyMediaInto(ok, dir)
      await registerPaths(Object.values(map))
      return map
    })
  )
}

