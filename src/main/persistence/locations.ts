/**
 * Where new projects are saved (PM-019 / PR-002). Stored in the app state dir
 * (`locations.json`), not in the renderer, because main enforces which folders
 * project files may be written to. Default: `<projects root>/Projects`.
 */
import { accessSync, constants, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, normalize } from 'node:path'

interface Stored {
  projectsDir?: string
}

export class ProjectLocations {
  constructor(
    private file: string,
    private defaultDir: () => string
  ) {}

  private read(): Stored {
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8')) as Stored
      return v && typeof v === 'object' ? v : {}
    } catch {
      return {}
    }
  }

  /** The chosen folder if it is still usable, else the default. */
  projectsDir(): string {
    const p = this.read().projectsDir
    if (p && isAbsolute(p)) {
      try {
        if (statSync(p).isDirectory()) return normalize(p)
      } catch {
        /* drive ejected / folder gone: fall back to the default */
      }
    }
    return this.defaultDir()
  }

  /** The stored choice (even if currently unavailable), or null for the default. */
  custom(): string | null {
    const p = this.read().projectsDir
    return p && isAbsolute(p) ? normalize(p) : null
  }

  /** Set (or reset with null) the projects folder. Throws if it can't be written. */
  set(dir: string | null): string {
    if (dir === null) {
      writeFileSync(this.file, JSON.stringify({}), 'utf8')
      return this.defaultDir()
    }
    if (typeof dir !== 'string' || !isAbsolute(dir) || dir.includes('\0')) throw new Error('Choose a folder')
    const d = normalize(dir)
    checkWritable(d)
    writeFileSync(this.file, JSON.stringify({ projectsDir: d }), 'utf8')
    return d
  }
}

/** Creates `dir` if needed and proves a file can be written there. */
export function checkWritable(dir: string): void {
  try {
    mkdirSync(dir, { recursive: true })
    accessSync(dir, constants.W_OK)
    const probe = join(dir, `.creatorland-write-test-${process.pid}`)
    writeFileSync(probe, 'ok')
    rmSync(probe, { force: true })
  } catch {
    throw new Error(`Can't save projects in “${dir}”: the folder is not writable`)
  }
}
