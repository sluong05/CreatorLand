/**
 * CO-011: stable ids for imported LUTs.
 *
 * A clip refers to an imported LUT as `user:#<uuid>` (STABLE_LUT_PREFIX). The
 * registry `Library/LUTs/.lut-ids.json` maps each uuid to the file's current
 * `<pack>/<file>` and the SHA-256 of its content, so renaming a LUT (in the app,
 * or in Finder: matched again by content hash) keeps every project working.
 *
 * Older projects use path ids (`user:<pack>/<file>`). They still load: renames
 * made in the app record the old path as an alias, and `migrateLutRefs` rewrites
 * them to stable ids when a project is opened.
 *
 * Entries whose file is gone are kept (small), so re-importing the same file
 * revives projects that used it.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Project } from '../../core/model/types'

export const STABLE_LUT_PREFIX = 'user:#'

export interface LutEntry {
  /** `<pack>/<file>` relative to the LUT library root. */
  rel: string
  /** Hex SHA-256 of the file content. */
  hash: string
  /** Earlier `<pack>/<file>` names (renamed in the app). */
  aliases?: string[]
}

interface Registry {
  version: 1
  entries: Record<string, LutEntry>
}

export function isStableLutId(id: string): boolean {
  return id.startsWith(STABLE_LUT_PREFIX) && /^[0-9a-f-]{36}$/i.test(id.slice(STABLE_LUT_PREFIX.length))
}

export function stableLutId(uuid: string): string {
  return `${STABLE_LUT_PREFIX}${uuid}`
}

function registryPath(root: string): string {
  return join(root, '.lut-ids.json')
}

/** Per-root cache (the file is small; writes go through `save`). */
const cache = new Map<string, Registry>()
let chain: Promise<unknown> = Promise.resolve()

/** Run registry updates one at a time (IPC calls may overlap). */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn)
  chain = p.catch(() => undefined)
  return p
}

export async function loadRegistry(root: string): Promise<Registry> {
  const hit = cache.get(root)
  if (hit) return hit
  let reg: Registry = { version: 1, entries: {} }
  try {
    const raw = JSON.parse(await readFile(registryPath(root), 'utf8')) as Partial<Registry>
    if (raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object') {
      for (const [k, e] of Object.entries(raw.entries)) {
        if (/^[0-9a-f-]{36}$/i.test(k) && e && typeof e.rel === 'string' && typeof e.hash === 'string')
          reg.entries[k] = { rel: e.rel, hash: e.hash, ...(Array.isArray(e.aliases) ? { aliases: e.aliases.filter((a) => typeof a === 'string').slice(-20) } : {}) }
      }
    }
  } catch {
    reg = { version: 1, entries: {} }
  }
  cache.set(root, reg)
  return reg
}

export async function saveRegistry(root: string, reg: Registry): Promise<void> {
  await mkdir(root, { recursive: true })
  const tmp = `${registryPath(root)}.tmp-${process.pid}`
  await writeFile(tmp, JSON.stringify(reg), 'utf8')
  await rename(tmp, registryPath(root))
  cache.set(root, reg)
}

/** Drop the in-memory copy (tests point the library at a new root). */
export function forgetRegistry(): void {
  cache.clear()
}

export async function fileHash(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}

/**
 * Give every LUT file under `root` (`rels` = its `<pack>/<file>` names) an id.
 * A file with no entry takes over an orphaned entry with the same content
 * (renamed or moved outside the app), else gets a new id. Returns rel -> uuid.
 */
export async function syncRegistry(root: string, rels: string[]): Promise<Map<string, string>> {
  const reg = await loadRegistry(root)
  const byRel = new Map<string, string>()
  for (const [id, e] of Object.entries(reg.entries)) byRel.set(e.rel, id)
  const present = new Set(rels)
  let changed = false
  const out = new Map<string, string>()
  const unmatched: string[] = []
  for (const rel of rels) {
    const id = byRel.get(rel)
    if (id) out.set(rel, id)
    else unmatched.push(rel)
  }
  for (const rel of unmatched) {
    const hash = await fileHash(join(root, rel)).catch(() => null)
    if (!hash) continue
    const orphan = Object.entries(reg.entries).find(([id, e]) => e.hash === hash && !present.has(e.rel) && ![...out.values()].includes(id))
    if (orphan) {
      const [id, e] = orphan
      reg.entries[id] = { ...e, rel, aliases: [...(e.aliases ?? []), e.rel].slice(-20) }
      out.set(rel, id)
    } else {
      const id = randomUUID()
      reg.entries[id] = { rel, hash }
      out.set(rel, id)
    }
    changed = true
  }
  if (changed) await saveRegistry(root, reg)
  return out
}

/** The registry entry of an id (`user:#<uuid>`), if any. */
export async function lutEntry(root: string, id: string): Promise<LutEntry | null> {
  if (!isStableLutId(id)) return null
  return (await loadRegistry(root)).entries[id.slice(STABLE_LUT_PREFIX.length)] ?? null
}

/** Record that `fromRel` was renamed to `toRel` (keeps its id; the old name becomes an alias). */
export async function noteRename(root: string, fromRel: string, toRel: string): Promise<void> {
  const reg = await loadRegistry(root)
  const id = Object.keys(reg.entries).find((k) => reg.entries[k].rel === fromRel)
  if (!id) return
  const e = reg.entries[id]
  reg.entries[id] = { ...e, rel: toRel, aliases: [...(e.aliases ?? []).filter((a) => a !== toRel), fromRel].slice(-20) }
  await saveRegistry(root, reg)
}

/** Current `<pack>/<file>` for an old path id's `<pack>/<file>` (it may have been renamed since). */
export async function relForLegacy(root: string, rel: string): Promise<{ id: string; rel: string } | null> {
  const reg = await loadRegistry(root)
  for (const [id, e] of Object.entries(reg.entries)) if (e.rel === rel) return { id, rel: e.rel }
  for (const [id, e] of Object.entries(reg.entries)) if (e.aliases?.includes(rel)) return { id, rel: e.rel }
  return null
}

/** Make sure the file still exists before trusting an entry. */
export async function exists(p: string): Promise<boolean> {
  return !!(await stat(p).catch(() => null))
}

/** Every FilterRef slot (filter + LUT) of every visual clip, top level and inside compound clips. */
export function forEachLutRef(project: Pick<Project, 'clips' | 'sequences'>, fn: (ref: { presetId: string }) => void): void {
  const lists = [project.clips, ...Object.values(project.sequences ?? {}).map((s) => s.clips)]
  for (const clips of lists)
    for (const c of Object.values(clips ?? {})) {
      if (!c || c.type === 'audio') continue
      const v = (c as { visual?: { filter?: { presetId: string } | null; lut?: { presetId: string } | null } }).visual
      if (v?.filter) fn(v.filter)
      if (v?.lut) fn(v.lut)
    }
}
