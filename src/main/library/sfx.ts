/**
 * Bundled sound-effects library (read-only, shipped inside the app at
 * <Resources>/sfx). Previews play straight from the bundle; a sound added to a
 * project is first copied to ~/Movies/CreatorLand/Library/Sound Effects/ so
 * projects keep working after the app is updated or moved.
 */
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { join, normalize, sep } from 'node:path'
import type { SfxCatalog, SfxSound } from '../../shared/sfx'
import { produceAtomically } from '../media/cache'
import { allowGeneratedRoot } from '../media/pathPolicy'
import { libraryRoot, safeName } from './library'

/** Folder holding catalog.json and the .ogg files. CREATORLAND_SFX_DIR overrides it (tests). */
export function sfxRoot(): string {
  if (process.env.CREATORLAND_SFX_DIR) return process.env.CREATORLAND_SFX_DIR
  const packaged = typeof process.resourcesPath === 'string' && !process.defaultApp && __dirname.includes('app.asar')
  return packaged ? join(process.resourcesPath, 'sfx') : join(__dirname, '../../resources/sfx')
}

let catalog: Promise<SfxCatalog> | null = null
let byId: Map<string, SfxSound> | null = null

const EMPTY: SfxCatalog = { version: 0, license: '', categories: [], sources: {}, sounds: [] }

export function loadSfxCatalog(): Promise<SfxCatalog> {
  catalog ??= readFile(join(sfxRoot(), 'catalog.json'), 'utf8')
    .then((t) => JSON.parse(t) as SfxCatalog)
    .then((c) => {
      byId = new Map(c.sounds.map((s) => [s.id, s]))
      allowGeneratedRoot(sfxRoot())
      return c
    })
    .catch((e) => {
      console.warn('[sfx] bundled sound library unavailable:', e instanceof Error ? e.message : e)
      catalog = null
      return EMPTY
    })
  return catalog
}

/** For tests. */
export function resetSfxCatalog(): void {
  catalog = null
  byId = null
}

async function soundFor(id: string): Promise<SfxSound> {
  await loadSfxCatalog()
  const s = byId?.get(id)
  if (!s) throw new Error(`Unknown sound effect: ${id}`)
  return s
}

function bundledPath(s: SfxSound): string {
  const root = normalize(sfxRoot())
  const p = normalize(join(root, s.file))
  if (!p.startsWith(root + sep)) throw new Error('Invalid sound path')
  return p
}

/** Path inside the app bundle, for previews (the bundle folder is readable by the renderer). */
export async function sfxPreviewPath(id: string): Promise<string> {
  return bundledPath(await soundFor(id))
}

export function sfxLibraryDir(): string {
  return join(libraryRoot(), 'Sound Effects')
}

/** Stable copy under ~/Movies/CreatorLand/Library/Sound Effects/<category>/ for use in projects. */
export async function sfxProjectPath(id: string): Promise<string> {
  const s = await soundFor(id)
  const src = bundledPath(s)
  const dir = join(sfxLibraryDir(), safeName(s.cat))
  // Names are unique within a category (the build script guarantees it).
  const out = join(dir, `${safeName(s.name)}.ogg`)
  const have = await stat(out).catch(() => null)
  if (have?.isFile() && have.size > 0) return out
  await mkdir(dir, { recursive: true })
  await produceAtomically(out, (tmp) => copyFile(src, tmp))
  return out
}
