/**
 * Crash-safe file writes. A write goes to a uniquely named temp file next to
 * the target, is flushed to the disk (fsync), and only then renamed over the
 * target, and the folder entry is flushed too. A crash or power cut at any
 * point leaves either the old file or the new one, never a half-written or
 * empty file. Without the fsync, APFS/ext4 can persist the rename before the
 * data, which is how "my project file is 0 bytes" happens after a power cut.
 *
 * Pure Node, no Electron import.
 */
import { open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

let tmpCounter = 0

/** A temp path next to `file` that no other write (in any process) uses. */
export function tempPathFor(file: string): string {
  return join(dirname(file), `.${basename(file)}.${process.pid}-${Date.now()}-${++tmpCounter}.tmp`)
}

async function syncDir(dir: string): Promise<void> {
  // Not supported everywhere (Windows); the rename is still atomic there.
  const fh = await open(dir, 'r').catch(() => null)
  if (!fh) return
  try {
    await fh.sync()
  } catch {
    /* ignore */
  } finally {
    await fh.close()
  }
}

/**
 * Write `data` to a temp file and fsync it, run `beforeReplace(tmp)` (e.g. to
 * verify it or rotate a backup), then atomically move it to `file`. The temp
 * file is removed if anything fails.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array, beforeReplace?: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = tempPathFor(file)
  try {
    const fh = await open(tmp, 'w', 0o644)
    try {
      await fh.writeFile(data)
      await fh.sync()
    } finally {
      await fh.close()
    }
    if (beforeReplace) await beforeReplace(tmp)
    await rename(tmp, file)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw e
  }
  await syncDir(dirname(file))
}

/**
 * Runs async tasks one at a time per key, in the order they were queued (an
 * autosave snapshot that arrives before a save's "clear" is written before it
 * is cleared, never after). A failed task doesn't block the ones behind it.
 */
export class KeyedQueue {
  private tails = new Map<string, Promise<unknown>>()

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve()
    const next = prev.then(task, task)
    const tail = next.catch(() => undefined)
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    return next
  }

  /** Resolves once everything queued so far (for any key) has finished. */
  async idle(): Promise<void> {
    while (this.tails.size) await Promise.all([...this.tails.values()])
  }
}
