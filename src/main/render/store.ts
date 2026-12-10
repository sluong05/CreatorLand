/**
 * Files of the render cache (`<cache>/render/{preview,export}/<key>.<ext>`):
 * content-addressed renders (core/render/renderCache.ts keys). Size-capped,
 * least recently used first (a file's mtime is bumped whenever it is used).
 */
import { existsSync, readdirSync, statSync, unlinkSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { cacheSubdir } from '../services/appPaths'
import { isCacheKey } from '../../core/render/renderCache'

export type RenderCacheKind = 'preview' | 'export'

const EXT: Record<RenderCacheKind, string> = { preview: 'mp4', export: 'mkv' }

/** Default caps (bytes); CREATORLAND_RENDER_CACHE_MB overrides both (tests). */
const DEFAULT_CAP: Record<RenderCacheKind, number> = { preview: 4 * 1024 ** 3, export: 4 * 1024 ** 3 }

export function renderCacheCap(kind: RenderCacheKind): number {
  const mb = Number(process.env.CREATORLAND_RENDER_CACHE_MB)
  return Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : DEFAULT_CAP[kind]
}

export function renderCacheDir(kind: RenderCacheKind): string {
  return cacheSubdir(join('render', kind))
}

export function renderCachePath(kind: RenderCacheKind, key: string): string {
  if (!isCacheKey(key)) throw new Error('Invalid render cache key')
  return join(renderCacheDir(kind), `${key}.${EXT[kind]}`)
}

/** Temporary path a render is written to before it is renamed into place. */
export function renderCacheTempPath(kind: RenderCacheKind, key: string): string {
  return join(renderCacheDir(kind), `${key}.${process.pid}.partial.${EXT[kind]}`)
}

/** Path of a finished cache file, or null; marks it as recently used. */
export function findRendered(kind: RenderCacheKind, key: string): string | null {
  if (!isCacheKey(key)) return null
  const p = renderCachePath(kind, key)
  if (!existsSync(p)) return null
  try {
    const now = new Date()
    utimesSync(p, now, now)
  } catch {
    /* read-only: still usable */
  }
  return p
}

export function renderCacheUsage(kind: RenderCacheKind): { bytes: number; files: number } {
  let bytes = 0
  let files = 0
  for (const f of listFiles(kind)) {
    bytes += f.size
    files++
  }
  return { bytes, files }
}

function listFiles(kind: RenderCacheKind): { path: string; size: number; mtime: number; partial: boolean }[] {
  const dir = renderCacheDir(kind)
  const out: { path: string; size: number; mtime: number; partial: boolean }[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    try {
      const st = statSync(p)
      if (st.isFile()) out.push({ path: p, size: st.size, mtime: st.mtimeMs, partial: name.includes('.partial.') })
    } catch {
      /* removed meanwhile */
    }
  }
  return out
}

/**
 * Delete least recently used files until the folder is within its cap.
 * `keep` (paths in use right now) are never deleted. Returns bytes freed.
 */
export function pruneRenderCache(kind: RenderCacheKind, keep: ReadonlySet<string> = new Set(), cap = renderCacheCap(kind)): number {
  const files = listFiles(kind).filter((f) => !f.partial)
  let total = files.reduce((n, f) => n + f.size, 0)
  let freed = 0
  files.sort((a, b) => a.mtime - b.mtime)
  for (const f of files) {
    if (total <= cap) break
    if (keep.has(f.path)) continue
    try {
      unlinkSync(f.path)
      total -= f.size
      freed += f.size
    } catch {
      /* in use / gone */
    }
  }
  return freed
}

/** Partial files left by a crash (older than an hour). */
export function removeStalePartials(kind: RenderCacheKind, maxAgeMs = 3600_000): void {
  const now = Date.now()
  for (const f of listFiles(kind)) {
    if (!f.partial || now - f.mtime < maxAgeMs) continue
    try {
      unlinkSync(f.path)
    } catch {
      /* ignore */
    }
  }
}
