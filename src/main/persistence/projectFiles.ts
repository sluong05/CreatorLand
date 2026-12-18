/**
 * Project files on disk. A project is one JSON file `<Name>.cland` (schema in
 * core/model/types.ts). Saves are atomic (temp file + rename) and keep the
 * previous version as `<Name>.cland.bak`, so a crash mid-save never destroys
 * work. Media paths are stored absolute AND relative to the project file, so a
 * moved or packaged project finds its media again.
 *
 * Pure Node (no Electron import) so it is unit-testable.
 */
import { copyFile, mkdir, readFile, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { createId } from '../../core/model/ids'
import { migrateProject, NewerProjectError, ProjectFormatError } from '../../core/model/migrations'
import { projectDuration } from '../../core/model/queries'
import { validateProject } from '../../core/model/validate'
import type { Project } from '../../core/model/types'
import { conversionReason } from '../../shared/mediaSupport'
import { isHeic } from '../media/derived'
import { migrateLutRefs } from '../library/library'
import { KeyedQueue, writeFileAtomic } from './durableFs'

export const PROJECT_EXT = 'cland'

export interface ProjectSummary {
  path: string
  id: string
  name: string
  updatedAt: string
  createdAt: string
  /** µs */
  duration: number
  width: number
  height: number
  aspectPreset: string
  mediaCount: number
  clipCount: number
  /** An original media file to use as the card cover (first visual clip), if any. */
  coverMediaPath?: string
  /** The project has a chosen cover (rendered into <state>/Covers/<id>.jpg by the editor). */
  hasCover?: boolean
}

export interface LoadedProject {
  project: Project
  path: string
  /** Media whose originals could not be found. */
  missing: number
  /** Media found again through the stored relative path (project or media moved together). */
  relinked: number
}

/** Remove characters macOS/Windows don't allow in file names. */
export function safeFileName(name: string): string {
  const s = name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').trim().slice(0, 120)
  return s || 'Untitled Project'
}

async function exists(p: string): Promise<boolean> {
  return !!(await stat(p).catch(() => null))
}

/** `<dir>/<name>.<ext>`, adding " 2", " 3"… if taken. */
export async function uniquePath(dir: string, name: string, ext = PROJECT_EXT, except?: string): Promise<string> {
  const base = safeFileName(name)
  for (let i = 1; ; i++) {
    const p = join(dir, `${i === 1 ? base : `${base} ${i}`}.${ext}`)
    if (p === except || !(await exists(p))) return p
  }
}

export function isProjectPath(p: unknown): p is string {
  return typeof p === 'string' && p.length < 4096 && !p.includes('\0') && isAbsolute(p) && extname(p).toLowerCase() === `.${PROJECT_EXT}`
}

/** Make a copy of the project ready to write next to `filePath` (relative media paths filled in). */
export function prepareForSave(project: Project, filePath: string): Project {
  const dir = dirname(filePath)
  const out: Project = JSON.parse(JSON.stringify(project))
  for (const m of Object.values(out.media)) {
    const rel = relative(dir, m.path)
    m.relativePath = rel.split(sep).join('/')
    delete m.missing
  }
  return out
}

const saveQueue = new KeyedQueue()

/**
 * Crash-safely write a project file (temp file + fsync + rename), keeping the
 * previous version as .bak. Saves to one path run one at a time. The .bak is
 * only replaced by a file that still parses, so a damaged project file never
 * overwrites the good backup.
 */
export function writeProjectFile(filePath: string, project: Project): Promise<void> {
  if (!isProjectPath(filePath)) return Promise.reject(new Error('Project files must end with .cland'))
  const errors = validateProject(project)
  if (errors.length) return Promise.reject(new Error(`Refusing to save an invalid project: ${errors[0]}`))
  const data = JSON.stringify(prepareForSave(project, filePath), null, 1)
  return saveQueue.run(normalize(filePath), async () => {
    await mkdir(dirname(filePath), { recursive: true })
    await writeFileAtomic(filePath, data, async (tmp) => {
      // Verify what hit the disk before replacing the real file.
      if ((await readFile(tmp, 'utf8')) !== data) throw new Error('The project could not be written correctly (disk full?)')
      await backUp(filePath)
    })
  })
}

/** Copy the current project file to .bak (atomically), if it is a readable project. */
async function backUp(filePath: string): Promise<void> {
  const current = await readFile(filePath, 'utf8').catch(() => null)
  if (current === null) return
  try {
    JSON.parse(current)
  } catch {
    return
  }
  await writeFileAtomic(`${filePath}.bak`, current).catch((e) => console.warn('[save] backup not written:', e))
}

async function parseFile(filePath: string): Promise<Project> {
  const text = await readFile(filePath, 'utf8')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ProjectFormatError('The project file is damaged (not valid JSON)')
  }
  const project = migrateProject(raw)
  const errors = validateProject(project)
  if (errors.length) throw new ProjectFormatError(`The project file is damaged: ${errors[0]}`)
  return project
}

/**
 * Read, migrate and validate a project, then resolve media: originals that
 * moved together with the project are found through `relativePath`; the rest
 * are flagged `missing` for the library's relink UI. Generated files (proxies,
 * conversions) that no longer exist are dropped so they get regenerated. A
 * damaged file falls back to its .bak copy.
 */
export async function readProjectFile(filePath: string): Promise<LoadedProject> {
  let project: Project
  try {
    project = await parseFile(filePath)
  } catch (e) {
    const bak = `${filePath}.bak`
    // PM-022: a project from a newer CreatorLand is refused as is; its older .bak must not open instead.
    if (e instanceof NewerProjectError || !(await exists(bak))) throw e
    try {
      project = await parseFile(bak)
    } catch {
      throw e
    }
  }
  return { project, path: filePath, ...(await resolveMedia(project, dirname(filePath))) }
}

/**
 * Check every media original (mutates `project`): find moved-together files
 * via relativePath (relative to `dir`), flag the rest missing, drop generated
 * files that no longer exist.
 */
export async function resolveMedia(project: Project, dir: string): Promise<{ missing: number; relinked: number }> {
  let missing = 0
  let relinked = 0
  for (const m of Object.values(project.media)) {
    delete m.missing
    if (!(await exists(m.path))) {
      const viaRel = m.relativePath ? normalize(resolve(dir, m.relativePath)) : null
      if (viaRel && (await exists(viaRel))) {
        m.path = viaRel
        relinked++
      } else {
        m.missing = true
        missing++
      }
    }
    if (m.proxyPath && !(await exists(m.proxyPath))) delete m.proxyPath
    if (m.reversedPath && !(await exists(m.reversedPath))) delete m.reversedPath
    if (m.derived) {
      const kept = []
      for (const d of m.derived) if (d && typeof d.path === 'string' && (await exists(d.path))) kept.push(d)
      if (kept.length) m.derived = kept
      else delete m.derived
    }
    if (m.convertedPath && !(await exists(m.convertedPath))) {
      delete m.convertedPath
      const note = isHeic(m.path) ? 'HEIC images are converted to PNG for editing' : conversionReason(m)
      if (note) m.conversionNote = note
    }
  }
  // MK-012: a cutout render that is gone (cache moved, other Mac) shows the original until rendered again.
  for (const clips of [project.clips, ...Object.values(project.sequences ?? {}).map((s) => s.clips)])
    for (const c of Object.values(clips)) {
      const cut = c.type !== 'audio' ? c.visual.cutout : null
      if (cut?.path && !(await exists(cut.path))) delete cut.path
    }
  // CO-011: imported LUTs referenced by file name move to their stable ids.
  await migrateLutRefs(project).catch(() => 0)
  return { missing, relinked }
}

export function summarize(project: Project, path: string): ProjectSummary {
  const firstVisual = Object.values(project.clips)
    .filter((c) => (c.type === 'video' || c.type === 'image') && 'mediaId' in c && project.media[c.mediaId] && !project.media[c.mediaId].missing)
    .sort((a, b) => a.start - b.start)[0] as { mediaId: string } | undefined
  const coverMedia = firstVisual ? project.media[firstVisual.mediaId] : Object.values(project.media).find((m) => m.kind !== 'audio')
  return {
    path,
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    createdAt: project.createdAt,
    duration: projectDuration(project),
    width: project.settings.width,
    height: project.settings.height,
    aspectPreset: project.settings.aspectPreset,
    mediaCount: Object.keys(project.media).length,
    clipCount: Object.keys(project.clips).length,
    coverMediaPath: coverMedia?.path,
    hasCover: !!project.cover
  }
}

/** Summaries of every readable project file in `dirs` plus `extra` paths (recents). Damaged files are skipped. */
export async function listProjects(dirs: string[], extra: string[] = []): Promise<ProjectSummary[]> {
  const paths = new Set<string>()
  for (const d of dirs) {
    const entries = await readdir(d).catch(() => [] as string[])
    for (const e of entries) if (e.toLowerCase().endsWith(`.${PROJECT_EXT}`)) paths.add(join(d, e))
  }
  for (const p of extra) if (isProjectPath(p)) paths.add(normalize(p))
  const out: ProjectSummary[] = []
  for (const p of paths) {
    try {
      out.push(summarize(await parseFile(p), p))
    } catch {
      /* unreadable or damaged: not listed */
    }
  }
  return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** A fresh copy of a project with a new identity (duplicate, template instance). */
export function withNewIdentity(project: Project, name: string): Project {
  const now = new Date().toISOString()
  return { ...JSON.parse(JSON.stringify(project)), id: createId('prj'), name, createdAt: now, updatedAt: now }
}

export async function duplicateProjectFile(path: string): Promise<string> {
  const { project } = await readProjectFile(path)
  const copy = withNewIdentity(project, `${project.name} copy`)
  const dest = await uniquePath(dirname(path), copy.name)
  await writeProjectFile(dest, copy)
  return dest
}

/** Rename both the project and its file. Returns the new path. */
export async function renameProjectFile(path: string, newName: string): Promise<string> {
  const name = newName.trim()
  if (!name) throw new Error('Name cannot be empty')
  const project = await parseFile(path)
  project.name = name
  project.updatedAt = new Date().toISOString()
  const dest = await uniquePath(dirname(path), name, PROJECT_EXT, path)
  await writeProjectFile(dest, project)
  if (dest !== path) {
    await rm(path, { force: true })
    await rm(`${path}.bak`, { force: true })
  }
  return dest
}

export interface PackageProgress {
  copiedBytes: number
  totalBytes: number
  file: string
}

/**
 * Copy a project and every original it uses into `<destParent>/<Name>/`
 * (`<Name>.cland` + `Media/`), rewriting media paths to the copies. Originals
 * are only read. Missing media is skipped and reported.
 */
export async function packageProject(
  project: Project,
  destParent: string,
  onProgress: (p: PackageProgress) => void = () => undefined
): Promise<{ dir: string; projectPath: string; copied: number; skipped: string[] }> {
  const folderName = safeFileName(project.name)
  let dir = join(destParent, folderName)
  for (let i = 2; await exists(dir); i++) dir = join(destParent, `${folderName} ${i}`)
  const mediaDir = join(dir, 'Media')
  await mkdir(mediaDir, { recursive: true })
  const out: Project = JSON.parse(JSON.stringify(project))
  const assets = Object.values(out.media)
  const sizes = await Promise.all(assets.map(async (m) => (await stat(m.path).catch(() => null))?.size ?? -1))
  const totalBytes = sizes.reduce((a, b) => a + Math.max(0, b), 0)
  let copiedBytes = 0
  let copied = 0
  const skipped: string[] = []
  const usedNames = new Set<string>()
  const bySource = new Map<string, string>()
  for (let i = 0; i < assets.length; i++) {
    const m = assets[i]
    if (sizes[i] < 0) {
      skipped.push(m.name)
      continue
    }
    let dest = bySource.get(m.path)
    if (!dest) {
      const ext = extname(m.path)
      const stem = safeFileName(basename(m.path, ext))
      let name = `${stem}${ext}`
      for (let n = 2; usedNames.has(name.toLowerCase()); n++) name = `${stem} ${n}${ext}`
      usedNames.add(name.toLowerCase())
      dest = join(mediaDir, name)
      onProgress({ copiedBytes, totalBytes, file: m.name })
      await copyFile(m.path, dest)
      copiedBytes += sizes[i]
      copied++
      bySource.set(m.path, dest)
    }
    m.path = dest
    delete m.missing
    delete m.proxyPath
    delete m.reversedPath
    delete m.derived
  }
  onProgress({ copiedBytes, totalBytes, file: '' })
  const projectPath = join(dir, `${folderName}.${PROJECT_EXT}`)
  await writeProjectFile(projectPath, out)
  return { dir, projectPath, copied, skipped }
}
