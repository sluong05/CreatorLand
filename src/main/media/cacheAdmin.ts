/**
 * Cache size and clearing (Settings > Storage). Only ever touches the app's
 * own cache dir (`cacheDir()`, CREATORLAND_CACHE in tests): generated files the
 * app can make again. User media, projects, recordings, cutouts and models live
 * elsewhere and are never listed or deleted here. Built-in library sounds and
 * stickers are in the cache too but projects reference them by path, so they
 * are not offered for clearing.
 */
import { lstat, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { CacheCategory, CacheCategoryStat } from '../../shared/ipc'
import { cacheDir } from '../services/appPaths'

/** Cache subfolders per category (names used by derived.ts, jobs.ts, audioPcm.ts, analysis, export). */
export const CACHE_CATEGORIES: { id: CacheCategory; label: string; description: string; dirs: string[] }[] = [
  { id: 'thumbnails', label: 'Thumbnails and posters', description: 'Timeline filmstrips and library covers', dirs: ['thumbs', 'posters'] },
  { id: 'waveforms', label: 'Waveforms', description: 'Audio waveforms drawn on clips', dirs: ['waveforms'] },
  { id: 'audio', label: 'Decoded audio', description: 'Audio decoded for playback, mixing and analysis', dirs: ['pcm'] },
  { id: 'analysis', label: 'Analysis results', description: 'Beats, loudness and stabilization measurements', dirs: ['analysis', 'stabilize'] },
  { id: 'proxies', label: 'Edit proxies', description: 'Low-resolution copies for smoother preview', dirs: ['proxies'] },
  { id: 'converted', label: 'Converted media', description: 'Playable copies of formats the preview cannot decode', dirs: ['converted'] },
  { id: 'export', label: 'Export scratch files', description: 'Temporary files left by exports', dirs: ['export'] },
  { id: 'derived', label: 'Noise reduction and smooth slow-mo', description: 'Denoised and optical-flow renders of clips (made again when needed)', dirs: ['derived'] },
  { id: 'render', label: 'Render cache', description: 'Pre-rendered heavy timeline sections (preview) and reusable export windows', dirs: ['render'] }
]

/** Bytes used by a file or folder (recursive; symlinks are counted, never followed). */
export async function diskUsage(path: string): Promise<{ bytes: number; files: number }> {
  const st = await lstat(path).catch(() => null)
  if (!st) return { bytes: 0, files: 0 }
  if (!st.isDirectory()) return { bytes: st.size, files: 1 }
  let bytes = 0
  let files = 0
  const entries = await readdir(path).catch(() => [] as string[])
  for (const e of entries) {
    const u = await diskUsage(join(path, e))
    bytes += u.bytes
    files += u.files
  }
  return { bytes, files }
}

export async function cacheStats(root = cacheDir()): Promise<CacheCategoryStat[]> {
  const out: CacheCategoryStat[] = []
  for (const c of CACHE_CATEGORIES) {
    let bytes = 0
    let files = 0
    for (const d of c.dirs) {
      const u = await diskUsage(join(root, d))
      bytes += u.bytes
      files += u.files
    }
    out.push({ id: c.id, label: c.label, description: c.description, bytes, files })
  }
  return out
}

export function isCacheCategory(v: unknown): v is CacheCategory {
  return typeof v === 'string' && CACHE_CATEGORIES.some((c) => c.id === v)
}

/**
 * Delete the contents of the given categories' folders (the folders stay).
 * Returns the bytes freed. `busy(category)` names a reason to skip one (a job
 * is writing there); skipped categories are reported, not cleared.
 */
export async function clearCache(categories: CacheCategory[], opts: { root?: string; busy?: (c: CacheCategory) => string | null } = {}): Promise<{ freed: number; skipped: { id: CacheCategory; reason: string }[] }> {
  const root = opts.root ?? cacheDir()
  let freed = 0
  const skipped: { id: CacheCategory; reason: string }[] = []
  for (const id of new Set(categories)) {
    const c = CACHE_CATEGORIES.find((x) => x.id === id)
    if (!c) continue
    const why = opts.busy?.(id) ?? null
    if (why) {
      skipped.push({ id, reason: why })
      continue
    }
    for (const d of c.dirs) {
      const dir = join(root, d)
      const entries = await readdir(dir).catch(() => [] as string[])
      for (const e of entries) {
        const p = join(dir, e)
        freed += (await diskUsage(p)).bytes
        await rm(p, { recursive: true, force: true })
      }
    }
  }
  return { freed, skipped }
}
