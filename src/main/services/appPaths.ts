/**
 * Where CreatorLand keeps its files. All generated data (thumbnails, waveforms,
 * proxies, conversions, PCM) lives under the cache dir; user projects live in
 * the projects root (default ~/Movies/CreatorLand).
 *
 * Tests and e2e runs override both with env vars so they never touch the
 * user's real folders:
 *   CREATORLAND_CACHE  cache dir
 *   CREATORLAND_HOME   projects root (contains Projects/ and Templates/)
 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

let electronApp: { getPath(name: 'userData' | 'home'): string } | null = null

/** Called from main/index.ts once Electron is available (kept optional so unit tests can import this). */
export function bindElectronApp(app: { getPath(name: 'userData' | 'home'): string }): void {
  electronApp = app
}

export function cacheDir(): string {
  const dir = process.env.CREATORLAND_CACHE || join(electronApp?.getPath('userData') ?? join(homedir(), '.creatorland'), 'Cache')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** `<cache>/<name>`, created if needed. */
export function cacheSubdir(name: string): string {
  const dir = join(cacheDir(), name)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Root for user projects, default ~/Movies/CreatorLand. */
export function projectsRoot(): string {
  return process.env.CREATORLAND_HOME || join(electronApp?.getPath('home') ?? homedir(), 'Movies', 'CreatorLand')
}

/** App-private state (autosaves, recents) that is not a cache. */
export function stateDir(name: string): string {
  const base = process.env.CREATORLAND_CACHE ? join(process.env.CREATORLAND_CACHE, '..', 'State') : (electronApp?.getPath('userData') ?? join(homedir(), '.creatorland'))
  const dir = join(base, name)
  mkdirSync(dir, { recursive: true })
  return dir
}
