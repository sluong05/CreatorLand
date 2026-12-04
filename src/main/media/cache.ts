/** Content-addressed keys for generated media (thumbnails, waveforms, proxies, conversions). */
import { createHash } from 'node:crypto'
import { rename, rm, stat } from 'node:fs/promises'

/** Stable key for one version of a file: changes when the file is replaced or edited. */
export function cacheKey(path: string, size: number, mtimeMs: number): string {
  return createHash('sha1').update(`${path}\0${size}\0${Math.round(mtimeMs)}`).digest('hex')
}

export async function fileKey(path: string): Promise<string> {
  const st = await stat(path)
  return cacheKey(path, st.size, st.mtimeMs)
}

export async function exists(path: string): Promise<boolean> {
  return !!(await stat(path).catch(() => null))
}

/**
 * Run `produce(tmpPath)` then atomically move the result to `finalPath`, so a
 * crash or cancel never leaves a half-written file that looks valid.
 */
export async function produceAtomically(finalPath: string, produce: (tmpPath: string) => Promise<void>): Promise<string> {
  if (await exists(finalPath)) return finalPath
  const dot = finalPath.lastIndexOf('.')
  const tmp = `${finalPath.slice(0, dot)}.partial-${process.pid}-${Date.now()}${finalPath.slice(dot)}`
  try {
    await produce(tmp)
    await rename(tmp, finalPath)
  } catch (e) {
    await rm(tmp, { force: true, recursive: true })
    throw e
  }
  return finalPath
}

/** Coalesces concurrent requests for the same key into one promise. */
export class InFlight<T> {
  private map = new Map<string, Promise<T>>()
  run(key: string, fn: () => Promise<T>): Promise<T> {
    const cur = this.map.get(key)
    if (cur) return cur
    const p = fn().finally(() => this.map.delete(key))
    this.map.set(key, p)
    return p
  }
}
