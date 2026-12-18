/**
 * Version history (PM-009): rolling snapshots of a project, written when it is
 * saved (by hand or by auto-save) and by the crash-recovery autosave, at most
 * one per `intervalMs` per project, plus the first change of every app session
 * (so three editing sessions leave three versions). Only the newest `keep` are
 * kept. Files: `<dir>/<projectId>/<epoch ms>.json.gz`. Pure Node; dir injected.
 *
 * Restoring never overwrites anything: the renderer opens the version as an
 * unsaved copy (new id, "(version …)" name).
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { migrateProject } from '../../core/model/migrations'
import { projectDuration } from '../../core/model/queries'
import type { Project } from '../../core/model/types'
import { validateProject } from '../../core/model/validate'
import { KeyedQueue, writeFileAtomic } from './durableFs'

export interface ProjectVersion {
  /** Snapshot id = its time in ms since the epoch (as a string). */
  id: string
  savedAt: string
  name: string
  clipCount: number
  trackCount: number
  /** µs */
  duration: number
  /** Why it was written: a file save or the background autosave. */
  reason: 'save' | 'autosave'
}

export interface VersionPolicy {
  /** Snapshots kept per project (1..200). */
  keep: number
  /** Minimum time between two snapshots of one project within a session (ms). */
  intervalMs: number
}

const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80)
export const DEFAULT_VERSION_POLICY: VersionPolicy = { keep: 20, intervalMs: 5 * 60_000 }

/** What a version compares on: everything but the save timestamp. */
function contentHash(p: Project): string {
  const { updatedAt: _u, ...rest } = p
  return createHash('sha1').update(JSON.stringify(rest)).digest('hex')
}

export function sanitizePolicy(p: Partial<VersionPolicy> | null | undefined, base: VersionPolicy = DEFAULT_VERSION_POLICY): VersionPolicy {
  const keep = Math.round(Number(p?.keep ?? base.keep))
  const intervalMs = Math.round(Number(p?.intervalMs ?? base.intervalMs))
  return {
    keep: Number.isFinite(keep) ? Math.min(200, Math.max(1, keep)) : base.keep,
    intervalMs: Number.isFinite(intervalMs) ? Math.min(24 * 3600_000, Math.max(0, intervalMs)) : base.intervalMs
  }
}

export class VersionStore {
  private last = new Map<string, { at: number; hash: string }>()
  private queue = new KeyedQueue()
  policy: VersionPolicy

  constructor(
    private dir: string,
    policy: Partial<VersionPolicy> = {},
    private now: () => number = Date.now
  ) {
    this.policy = sanitizePolicy(policy)
  }

  private projectDir(projectId: string): string {
    return join(this.dir, safeId(projectId))
  }

  private async ids(projectId: string): Promise<string[]> {
    const entries = await readdir(this.projectDir(projectId)).catch(() => [] as string[])
    return entries
      .map((e) => /^(\d{10,16})\.json\.gz$/.exec(e)?.[1])
      .filter((x): x is string => !!x)
      .sort((a, b) => Number(b) - Number(a))
  }

  /**
   * Maybe write a snapshot. Skipped when nothing changed since the last snapshot,
   * or one was written less than `intervalMs` ago in this session. Returns the new id or null.
   */
  record(project: Project, reason: ProjectVersion['reason']): Promise<string | null> {
    // One at a time per project: a save and an autosave arriving together can't both pass the interval check.
    return this.queue.run(project.id, () => this.recordNow(project, reason))
  }

  private async recordNow(project: Project, reason: ProjectVersion['reason']): Promise<string | null> {
    const hash = contentHash(project)
    const prev = this.last.get(project.id)
    const t = this.now()
    if (prev && (prev.hash === hash || t - prev.at < this.policy.intervalMs)) return null
    if (!prev) {
      // First snapshot this session: skip if identical to the newest one on disk.
      const newest = (await this.ids(project.id))[0]
      if (newest) {
        const old = await this.rawMeta(project.id, newest).catch(() => null)
        if (old?.hash === hash) {
          this.last.set(project.id, { at: t, hash })
          return null
        }
      }
    }
    const dir = this.projectDir(project.id)
    await mkdir(dir, { recursive: true })
    let at = t
    const existing = new Set(await this.ids(project.id))
    while (existing.has(String(at))) at++
    const id = String(at)
    const meta: ProjectVersion = {
      id,
      savedAt: new Date(at).toISOString(),
      name: project.name,
      clipCount: Object.keys(project.clips).length,
      trackCount: project.tracks.length,
      duration: projectDuration(project),
      reason
    }
    const file = join(dir, `${id}.json.gz`)
    await writeFileAtomic(file, gzipSync(Buffer.from(JSON.stringify({ meta: { ...meta, hash }, project }), 'utf8')))
    this.last.set(project.id, { at: t, hash })
    await this.prune(project.id)
    return id
  }

  async prune(projectId: string): Promise<void> {
    const ids = await this.ids(projectId)
    for (const old of ids.slice(this.policy.keep)) await rm(join(this.projectDir(projectId), `${old}.json.gz`), { force: true })
  }

  /** Newest first. */
  async list(projectId: string): Promise<ProjectVersion[]> {
    const out: ProjectVersion[] = []
    for (const id of await this.ids(projectId)) {
      try {
        const raw = JSON.parse(gunzipSync(await readFile(join(this.projectDir(projectId), `${id}.json.gz`))).toString('utf8'))
        if (raw?.meta) {
          const { hash: _h, ...meta } = raw.meta
          out.push({ ...meta, id })
        }
      } catch {
        /* damaged snapshot: not listed */
      }
    }
    return out
  }

  private async rawMeta(projectId: string, versionId: string): Promise<{ hash?: string } | null> {
    const raw = JSON.parse(gunzipSync(await readFile(join(this.projectDir(projectId), `${versionId}.json.gz`))).toString('utf8'))
    return raw?.meta ?? null
  }

  async read(projectId: string, versionId: string): Promise<Project> {
    if (!/^\d{10,16}$/.test(versionId)) throw new Error('Invalid version')
    const raw = JSON.parse(gunzipSync(await readFile(join(this.projectDir(projectId), `${versionId}.json.gz`))).toString('utf8'))
    const project = migrateProject(raw.project)
    const errors = validateProject(project)
    if (errors.length) throw new Error(`This version is damaged: ${errors[0]}`)
    return project
  }

  async remove(projectId: string): Promise<void> {
    await rm(this.projectDir(projectId), { recursive: true, force: true })
    this.last.delete(projectId)
  }
}
