/** Finding moved or missing originals. */
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { FileCheckStatus, RelinkMatch } from '../../shared/ipc'

export async function checkFile(path: string, fileSize?: number): Promise<FileCheckStatus> {
  const st = await stat(path).catch(() => null)
  if (!st || !st.isFile()) return 'missing'
  if (typeof fileSize === 'number' && fileSize > 0 && st.size !== fileSize) return 'changed'
  return 'ok'
}

/**
 * Search `root` recursively (bounded depth and entry count, skipping hidden
 * folders and macOS bundles) for files with the wanted names. When several
 * candidates share a name, the one whose size matches wins.
 */
export async function findInFolder(
  root: string,
  wanted: { id: string; name: string; fileSize?: number }[],
  limits = { maxDepth: 8, maxEntries: 200_000 }
): Promise<RelinkMatch[]> {
  const byName = new Map<string, { id: string; fileSize?: number }[]>()
  for (const w of wanted) {
    const k = basename(w.name).toLowerCase()
    byName.set(k, [...(byName.get(k) ?? []), w])
  }
  const best = new Map<string, { path: string; exact: boolean }>()
  let seen = 0
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > limits.maxDepth || seen > limits.maxEntries) return
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (++seen > limits.maxEntries) return
      if (e.name.startsWith('.')) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (/\.(app|photoslibrary|fcpbundle)$/i.test(e.name)) continue
        await walk(full, depth + 1)
      } else if (e.isFile()) {
        const ws = byName.get(e.name.toLowerCase())
        if (!ws) continue
        const size = (await stat(full).catch(() => null))?.size
        for (const w of ws) {
          const exact = w.fileSize === undefined || w.fileSize === size
          const cur = best.get(w.id)
          if (!cur || (!cur.exact && exact)) best.set(w.id, { path: full, exact })
        }
      }
    }
  }
  await walk(root, 0)
  return [...best.entries()].map(([id, v]) => ({ id, path: v.path }))
}
