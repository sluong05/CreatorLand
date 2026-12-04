/**
 * Which local files the renderer may read.
 *
 * The renderer can only read media files that the user explicitly chose
 * (file dialog, drag & drop, or paths stored in a project file the user
 * opened). Each path is validated here before being added to the allowlist:
 * absolute, normalized, an existing regular file, with a supported media
 * extension. The `clmedia://` protocol refuses anything not on the list.
 */
import { stat } from 'node:fs/promises'
import { isAbsolute, normalize } from 'node:path'
import { mediaKindForPath } from '../../shared/mediaFormats'

const allowed = new Set<string>()

export async function validateMediaPath(p: unknown): Promise<string> {
  if (typeof p !== 'string' || p.length === 0 || p.length > 4096) throw new Error('Invalid path')
  if (p.includes('\0')) throw new Error('Invalid path')
  if (!isAbsolute(p)) throw new Error('Path must be absolute')
  const norm = normalize(p)
  if (!mediaKindForPath(norm)) throw new Error(`Unsupported file type: ${norm.split(/[\\/]/).pop()}`)
  const st = await stat(norm).catch(() => null)
  if (!st) throw new Error('File not found')
  if (!st.isFile()) throw new Error('Not a regular file')
  return norm
}

export async function registerPaths(paths: unknown): Promise<string[]> {
  if (!Array.isArray(paths)) return []
  const out: string[] = []
  for (const p of paths.slice(0, 10_000)) {
    try {
      const ok = await validateMediaPath(p)
      allowed.add(ok)
      out.push(ok)
    } catch {
      // skip invalid entries; caller compares input vs output to report
    }
  }
  return out
}

export function isAllowed(p: string): boolean {
  return allowed.has(normalize(p))
}
