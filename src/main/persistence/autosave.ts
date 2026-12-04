/**
 * Crash recovery. While a project has unsaved changes the renderer sends a
 * snapshot every few seconds; it is written (atomically) to
 * `<state>/Autosave/<projectId>.json`. A successful save, or closing with
 * "Don't Save", deletes it. So any snapshot still present at startup belongs
 * to a session that ended unexpectedly, and the dashboard offers to recover it.
 *
 * Also keeps the recent-projects list. Pure Node; the directory is injected.
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { migrateProject } from '../../core/model/migrations'
import { validateProject } from '../../core/model/validate'
import type { Project } from '../../core/model/types'

export interface RecoverySnapshot {
  projectId: string
  name: string
  savedAt: string
  /** The project's file, if it had been saved before. */
  projectPath: string | null
  /** Whether the snapshot is newer than the project file (otherwise it's stale and can be discarded). */
  newerThanFile: boolean
}

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)

export class AutosaveStore {
  constructor(private dir: string) {}

  private file(projectId: string): string {
    return join(this.dir, `${safeId(projectId)}.json`)
  }

  async write(project: Project, projectPath: string | null): Promise<void> {
    await mkdir(this.dir, { recursive: true })
    const f = this.file(project.id)
    const tmp = `${f}.tmp`
    await writeFile(tmp, JSON.stringify({ savedAt: new Date().toISOString(), projectPath, project }), 'utf8')
    await rename(tmp, f)
  }

  async clear(projectId: string): Promise<void> {
    await rm(this.file(projectId), { force: true })
  }

  async list(): Promise<RecoverySnapshot[]> {
    const entries = await readdir(this.dir).catch(() => [] as string[])
    const out: RecoverySnapshot[] = []
    for (const e of entries) {
      if (!e.endsWith('.json')) continue
      try {
        const raw = JSON.parse(await readFile(join(this.dir, e), 'utf8')) as { savedAt: string; projectPath: string | null; project: Project }
        const fileMtime = raw.projectPath ? (await stat(raw.projectPath).catch(() => null))?.mtimeMs : undefined
        out.push({
          projectId: raw.project.id,
          name: raw.project.name,
          savedAt: raw.savedAt,
          projectPath: raw.projectPath,
          newerThanFile: fileMtime === undefined || Date.parse(raw.savedAt) > fileMtime
        })
      } catch {
        await rm(join(this.dir, e), { force: true })
      }
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  }

  async read(projectId: string): Promise<{ project: Project; projectPath: string | null }> {
    const raw = JSON.parse(await readFile(this.file(projectId), 'utf8')) as { projectPath: string | null; project: unknown }
    const project = migrateProject(raw.project)
    const errors = validateProject(project)
    if (errors.length) throw new Error(`Recovered project is damaged: ${errors[0]}`)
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
    await writeFile(this.file, JSON.stringify(list), 'utf8')
  }

  async replace(from: string, to: string | null): Promise<void> {
    const list = (await this.get()).flatMap((p) => (p === from ? (to ? [to] : []) : [p]))
    await writeFile(this.file, JSON.stringify(list), 'utf8')
  }
}
