/**
 * The user's library data (core/library/userLibrary.ts): favourites, recents,
 * saved presets, brand kit and default text style, in one JSON file in the app
 * data folder. Validated with the core sanitizer on every read and write;
 * writes are atomic (temp file + rename) and serialized.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { emptyUserLibrary, sanitizeUserLibrary, type UserLibrary } from '../../core/library/userLibrary'

const MAX_FILE_BYTES = 20 * 1024 * 1024

export class UserLibraryStore {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly file: string) {}

  static inDir(dir: string): UserLibraryStore {
    return new UserLibraryStore(join(dir, 'user-library.json'))
  }

  async get(): Promise<UserLibrary> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return emptyUserLibrary()
    }
    if (raw.length > MAX_FILE_BYTES) return emptyUserLibrary()
    try {
      return sanitizeUserLibrary(JSON.parse(raw))
    } catch {
      return emptyUserLibrary()
    }
  }

  /** Validate and store; resolves with what was stored. */
  set(input: unknown): Promise<UserLibrary> {
    const lib = sanitizeUserLibrary(input)
    const body = JSON.stringify(lib, null, 1)
    if (body.length > MAX_FILE_BYTES) return Promise.reject(new Error('Your library is too large to save'))
    const run = async () => {
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      await writeFile(tmp, body, 'utf8')
      await rename(tmp, this.file)
      return lib
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }
}
