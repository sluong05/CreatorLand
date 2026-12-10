/**
 * The stored main-process app settings (no Electron imports, so the media job
 * queue and tests can use it): hardware decoding, proxy folder, native theme.
 * One JSON file in the app state folder.
 */
import { accessSync, constants, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSettingsState, NativeThemeSource } from '../shared/appSettings'
import { cacheSubdir, stateDir } from './services/appPaths'
import { allowGeneratedRoot } from './media/pathPolicy'

export interface Stored {
  hardwareDecoding: boolean
  proxyFolder: string | null
  theme: NativeThemeSource
}

export const DEFAULTS: Stored = { hardwareDecoding: true, proxyFolder: null, theme: 'dark' }

let stored: Stored | null = null
let decodingActive = true

export function setDecodingActive(on: boolean): void {
  decodingActive = on
}

export function file(): string {
  return join(stateDir('settings'), 'app-settings.json')
}

/** Validate a stored settings object (exported for tests). */
export function sanitizeStored(raw: unknown): Stored {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    hardwareDecoding: typeof r.hardwareDecoding === 'boolean' ? r.hardwareDecoding : DEFAULTS.hardwareDecoding,
    proxyFolder: typeof r.proxyFolder === 'string' && r.proxyFolder.startsWith('/') && r.proxyFolder.length < 4096 && !r.proxyFolder.includes('\0') ? r.proxyFolder : null,
    theme: r.theme === 'light' || r.theme === 'system' ? r.theme : 'dark'
  }
}

export function load(): Stored {
  if (stored) return stored
  try {
    stored = sanitizeStored(JSON.parse(readFileSync(file(), 'utf8')))
  } catch {
    stored = { ...DEFAULTS }
  }
  return stored
}

export function save(patch: Partial<Stored>): Stored {
  stored = { ...load(), ...patch }
  try {
    writeFileSync(file(), JSON.stringify(stored, null, 2))
  } catch (e) {
    console.warn('[settings] could not save app settings', e)
  }
  return stored
}

export function usable(dir: string | null): boolean {
  if (!dir) return false
  try {
    if (!statSync(dir).isDirectory()) return false
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** Where new proxies go: the chosen folder when it is there and writable, else the cache. */
export function proxyDir(): string {
  const custom = load().proxyFolder
  if (custom && usable(custom)) {
    allowGeneratedRoot(custom)
    return custom
  }
  return cacheSubdir('proxies')
}

export function state(): AppSettingsState {
  const s = load()
  const custom = !!s.proxyFolder
  const unavailable = custom && !usable(s.proxyFolder)
  return { hardwareDecoding: s.hardwareDecoding, hardwareDecodingActive: decodingActive, proxyFolder: custom && !unavailable ? s.proxyFolder! : cacheSubdir('proxies'), proxyFolderCustom: custom, proxyFolderUnavailable: unavailable }
}


/** Forget the cached settings (tests). */
export function resetSettingsCacheForTests(): void {
  stored = null
}
