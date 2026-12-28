/**
 * Crash recovery. While a project has unsaved changes the renderer sends a
 * snapshot every few seconds; it is written to `<state>/Autosave/<projectId>.json`
 * with a crash-safe write (temp file, fsync, rename), and the snapshot it
 * replaces is kept as `<projectId>.prev.json`, so one damaged snapshot never
 * loses the work. A successful save, or closing with "Don't Save", deletes
 * both. So any snapshot still present at startup belongs to a session that
 * ended unexpectedly, and the dashboard offers to recover it.
 *
 * Writes and clears of one project run one at a time in arrival order (a
 * snapshot can't land after the save that cleared it). A snapshot whose
 * content is identical to the saved project file is stale, whatever the
 * clocks say. Snapshots that can't be read are moved to `Damaged/`, never
 * deleted; snapshots from a newer CreatorLand are left alone.
 *
 * Also keeps the recent-projects list. Pure Node; the directory is injected.
 */
import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { migrateProject } from '../../core/model/migrations'
import { validateProject } from '../../core/model/validate'
import type { Project } from '../../core/model/types'
import { KeyedQueue, writeFileAtomic } from './durableFs'
import { prepareForSave } from './projectFiles'

export interface RecoverySnapshot {
  projectId: string
  name: string
  savedAt: string
  /** The project's file, if it had been saved before. */
  projectPath: string | null
  /** Whether the snapshot has work the project file doesn't (otherwise it's stale and can be discarded). */
  newerThanFile: boolean
  /** The newest snapshot was damaged; this is the one before it (a few seconds older). */
  fromPrevious?: boolean
}

interface SnapshotFile {
  savedAt: string
  projectPath: string | null
  project: unknown
}

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
const PREV = '.prev.json'

/** Project content as stored in its file, minus the save timestamp (what "same work" compares on). */
function contentKey(project: Project, projectPath: string | null): string {
  const p = projectPath ? prepareForSave(project, projectPath) : (JSON.parse(JSON.stringify(project)) as Project)
  const { updatedAt: _u, ...rest } = p
  return createHash('sha1').update(JSON.stringify(rest)).digest('hex')
}

export class AutosaveStore {
  private queue = new KeyedQueue()
  /** Content last written per project (skip rewriting an unchanged snapshot). */
  private lastWritten = new Map<string, string>()

  constructor(private dir: string) {}

  private file(projectId: string): string {
    return join(this.dir, `${safeId(projectId)}.json`)
  }

  private prevFile(projectId: string): string {
    return join(this.dir, `${safeId(projectId)}${PREV}`)
  }

  /** Write a snapshot. Returns false when it was skipped because nothing changed since the last one. */
  write(project: Project, projectPath: string | null): Promise<boolean> {
    const body = JSON.stringify(project)
    const key = createHash('sha1').update(body).update(String(projectPath)).digest('hex')
    return this.queue.run(project.id, async () => {
      if (this.lastWritten.get(project.id) === key) return false
      await mkdir(this.dir, { recursive: true })
      const f = this.file(project.id)
      const data = `{"savedAt":${JSON.stringify(new Date().toISOString())},"projectPath":${JSON.stringify(projectPath)},"project":${body}}`
      await writeFileAtomic(f, data, async () => {
        // Keep the snapshot being replaced as the fallback.
        await rename(f, this.prevFile(project.id)).catch((e: NodeJS.ErrnoException) => {
          if (e.code !== 'ENOENT') throw e
        })
      })
      this.lastWritten.set(project.id, key)
      return true
    })
  }

  clear(projectId: string): Promise<void> {
    return this.queue.run(projectId, async () => {
      this.lastWritten.delete(projectId)
      await rm(this.file(projectId), { force: true })
      await rm(this.prevFile(projectId), { force: true })
    })
  }

  /** Resolves when every queued write/clear has finished (tests, quitting). */
  idle(): Promise<void> {
    return this.queue.idle()
  }

  /** Parse, migrate and validate one snapshot file. Throws with `unreadable` set when it isn't JSON. */
  private async load(file: string): Promise<{ raw: SnapshotFile; project: Project }> {
    let raw: SnapshotFile
    try {
      raw = JSON.parse(await readFile(file, 'utf8')) as SnapshotFile
      if (!raw || typeof raw !== 'object' || !raw.project) throw new Error('not a snapshot')
    } catch (e) {
      throw Object.assign(new Error(`Snapshot is damaged: ${e instanceof Error ? e.message : String(e)}`), { unreadable: true })
    }
    const project = migrateProject(raw.project)
    const errors = validateProject(project)
    if (errors.length) throw new Error(`Recovered project is damaged: ${errors[0]}`)
    return { raw, project }
  }

  /** The newest usable snapshot of a project: the latest, else the one before it. */
  private async best(projectId: string): Promise<{ raw: SnapshotFile; project: Project; fromPrevious: boolean }> {
    let first: unknown = null
    for (const [file, fromPrevious] of [[this.file(projectId), false], [this.prevFile(projectId), true]] as const) {
      try {
        return { ...(await this.load(file)), fromPrevious }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue
        first ??= e
      }
    }
    throw first ?? Object.assign(new Error('No recovery snapshot'), { code: 'ENOENT' })
  }

  private async quarantine(name: string): Promise<void> {
    const damaged = join(this.dir, 'Damaged')
    await mkdir(damaged, { recursive: true })
    await rename(join(this.dir, name), join(damaged, `${Date.now()}-${name}`)).catch(() => undefined)
  }

  async list(): Promise<RecoverySnapshot[]> {
    const entries = await readdir(this.dir).catch(() => [] as string[])
    const ids = new Set<string>()
    for (const e of entries) {
      if (e.endsWith(PREV)) ids.add(e.slice(0, -PREV.length))
      else if (e.endsWith('.json')) ids.add(e.slice(0, -'.json'.length))
    }
    const out: RecoverySnapshot[] = []
    for (const id of ids) {
      await this.queue.run(id, async () => {
        let snap: Awaited<ReturnType<AutosaveStore['best']>>
        try {
          snap = await this.best(id)
        } catch (e) {
          // Unreadable files are set aside (never deleted); newer-format or invalid ones stay put.
          for (const name of [`${id}.json`, `${id}${PREV}`]) {
            if (!entries.includes(name)) continue
            const bad = await this.load(join(this.dir, name)).then(
              () => false,
              (err: { unreadable?: boolean }) => !!err.unreadable
            )
            if (bad) await this.quarantine(name)
          }
          if (!(e as { unreadable?: boolean }).unreadable && (e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[autosave] snapshot not offered:', (e as Error).message)
          return
        }
        const { raw, project, fromPrevious } = snap
        out.push({
          projectId: project.id,
          name: project.name,
          savedAt: raw.savedAt,
          projectPath: raw.projectPath,
          newerThanFile: await this.hasUnsavedWork(project, raw),
          ...(fromPrevious ? { fromPrevious } : {})
        })
      })
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }

  /** Does the snapshot hold work its project file doesn't? */
  private async hasUnsavedWork(project: Project, raw: SnapshotFile): Promise<boolean> {
    if (!raw.projectPath) return true
    const st = await stat(raw.projectPath).catch(() => null)
    if (!st) return true
    if (!(Date.parse(raw.savedAt) > st.mtimeMs)) return false
    // Written after the file, but maybe with exactly the saved content (a snapshot racing a save).
    try {
      const saved = migrateProject(JSON.parse(await readFile(raw.projectPath, 'utf8')))
      return contentKey(project, raw.projectPath) !== contentKey(saved, raw.projectPath)
    } catch {
      return true
    }
  }

  async read(projectId: string): Promise<{ project: Project; projectPath: string | null }> {
    const { raw, project } = await this.queue.run(projectId, () => this.best(projectId))
    return { project, projectPath: raw.projectPath }
  }
}

export class RecentList {
  constructor(
    private file: string,
    private max = 20
  ) {}

  async get(): Promise<string[]> {
    try {
      const v = JSON.parse(await readFile(this.file, 'utf8'))
      return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  async add(path: string): Promise<void> {
    const list = [path, ...(await this.get()).filter((p) => p !== path)].slice(0, this.max)
    await writeFileAtomic(this.file, JSON.stringify(list))
  }

  async replace(from: string, to: string | null): Promise<void> {
    const list = (await this.get()).flatMap((p) => (p === from ? (to ? [to] : []) : [p]))
    await writeFileAtomic(this.file, JSON.stringify(list))
  }
}
