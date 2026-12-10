/**
 * Built-in content (synthesized sounds, rasterized stickers) and user content
 * packs (stickers, sounds, .cube / .3dl LUTs) copied into the projects root:
 *
 *   ~/Movies/CreatorLand/Library/Stickers/<pack>/...
 *   ~/Movies/CreatorLand/Library/Sounds/<pack>/...
 *   ~/Movies/CreatorLand/Library/LUTs/<pack>/...
 *
 * Packs are COPIES, so removing a pack never touches the user's originals and
 * projects keep working when the source folder moves.
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, normalize, sep } from 'node:path'
import { encodeWav, renderSound, soundDef } from '../../core/audio/synth'
import { isBuiltinSticker } from '../../core/library/stickers'
import { parseLutFile } from '../../core/effects/lut'
import { MEDIA_EXTENSIONS } from '../../shared/mediaFormats'
import type { LibraryPackKind, PackInfo } from '../../shared/ipc'
import { cacheSubdir, projectsRoot } from '../services/appPaths'
import { InFlight, produceAtomically } from '../media/cache'
import { allowGeneratedRoot, registerPaths } from '../media/pathPolicy'
import type { Project } from '../../core/model/types'
import { exists, forEachLutRef, isStableLutId, lutEntry, noteRename, relForLegacy, serial, stableLutId, syncRegistry } from './lutIds'

/** Bump when the synth or sticker art changes so caches regenerate. */
export const BUILTIN_VERSION = 1

const KIND_DIR: Record<LibraryPackKind, string> = { stickers: 'Stickers', sounds: 'Sounds', luts: 'LUTs' }

export const PACK_EXTENSIONS: Record<LibraryPackKind, readonly string[]> = {
  // Animated stickers: transparent WebM (VP9 alpha) / MOV (ProRes 4444) play as video clips.
  stickers: ['png', 'webp', 'gif', 'jpg', 'jpeg', 'webm', 'mov'],
  sounds: MEDIA_EXTENSIONS.audio,
  luts: ['cube', '3dl']
}

const MAX_PACK_FILES = 2000
const MAX_FILE_BYTES = 500 * 1024 * 1024

export function libraryRoot(): string {
  return join(projectsRoot(), 'Library')
}

export function packKindDir(kind: LibraryPackKind): string {
  return join(libraryRoot(), KIND_DIR[kind])
}

/** Pack and file names: no path separators, no leading dots, sane length. */
export function safeName(name: string): string {
  const s = name
    .replace(/[\\/:*?"<>|\0]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
  return s || 'Pack'
}

function hasExt(kind: LibraryPackKind, file: string): boolean {
  return PACK_EXTENSIONS[kind].includes(extname(file).slice(1).toLowerCase())
}

const sounds = new InFlight<string>()

/** WAV path of a built-in sound, rendered on first use. */
export async function builtinSoundPath(id: string): Promise<string> {
  const def = soundDef(id)
  if (!def) throw new Error(`Unknown sound: ${id}`)
  const out = join(cacheSubdir('library-sounds'), `${id}-v${BUILTIN_VERSION}.wav`)
  return sounds.run(out, () =>
    produceAtomically(out, async (tmp) => {
      await writeFile(tmp, encodeWav(renderSound(id)))
    })
  )
}

function stickerFile(id: string): string {
  return join(cacheSubdir('library-stickers'), `${id}-v${BUILTIN_VERSION}.png`)
}

export async function cachedStickerPath(id: string): Promise<string | null> {
  if (!isBuiltinSticker(id)) return null
  const p = stickerFile(id)
  return (await stat(p).catch(() => null)) ? p : null
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export async function storeSticker(id: string, png: Uint8Array): Promise<string> {
  if (!isBuiltinSticker(id)) throw new Error(`Unknown sticker: ${id}`)
  if (!(png instanceof Uint8Array) || png.length < 8 || png.length > 8 * 1024 * 1024) throw new Error('Invalid sticker image')
  if (!PNG_MAGIC.every((b, i) => png[i] === b)) throw new Error('Sticker image must be a PNG')
  const out = stickerFile(id)
  await produceAtomically(out, async (tmp) => writeFile(tmp, png))
  return out
}

async function walk(dir: string, depth = 0, out: string[] = []): Promise<string[]> {
  if (depth > 4 || out.length >= MAX_PACK_FILES) return out
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) await walk(p, depth + 1, out)
    else if (e.isFile()) out.push(p)
    if (out.length >= MAX_PACK_FILES) break
  }
  return out
}

export async function listPacks(kind: LibraryPackKind): Promise<PackInfo[]> {
  const root = packKindDir(kind)
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => [])
  const packs: PackInfo[] = []
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue
    const files = (await walk(join(root, d.name))).filter((f) => hasExt(kind, f)).sort()
    packs.push({ name: d.name, files: files.map((path) => ({ name: basename(path), path })) })
  }
  packs.sort((a, b) => a.name.localeCompare(b.name))
  if (kind === 'luts') await assignLutIds(packs)
  return packs
}

/** CO-011: give imported LUTs (direct children of a pack folder) their stable ids. */
async function assignLutIds(packs: PackInfo[]): Promise<void> {
  const root = normalize(packKindDir('luts'))
  const rel = (p: string) => normalize(p).slice(root.length + 1).split(sep).join('/')
  const rels = packs.flatMap((p) => p.files.map((f) => rel(f.path))).filter((r) => r.split('/').length === 2)
  const ids = await serial(() => syncRegistry(root, rels))
  for (const p of packs)
    for (const f of p.files) {
      const id = ids.get(rel(f.path))
      if (id) f.id = stableLutId(id)
    }
}

/**
 * Copy supported files from `sources` (a folder, or individual files) into a
 * new pack. Unsupported files are skipped; invalid .cube files are rejected.
 */
export async function importPack(kind: LibraryPackKind, sources: string[], packName?: string): Promise<PackInfo & { skipped: number }> {
  if (!sources.length) throw new Error('Nothing to import')
  const files: string[] = []
  for (const s of sources) {
    const st = await stat(s).catch(() => null)
    if (!st) continue
    if (st.isDirectory()) files.push(...(await walk(s)))
    else if (st.isFile()) files.push(s)
  }
  const wanted = files.filter((f) => hasExt(kind, f))
  if (!wanted.length) throw new Error(`No supported files found (${PACK_EXTENSIONS[kind].join(', ')})`)
  const firstStat = await stat(sources[0]).catch(() => null)
  const base = safeName(packName ?? (sources.length === 1 && firstStat?.isDirectory() ? basename(sources[0]) : 'Imported'))
  const root = packKindDir(kind)
  await mkdir(root, { recursive: true })
  // Unique pack folder name.
  let name = base
  for (let i = 2; await stat(join(root, name)).catch(() => null); i++) name = `${base} ${i}`
  const dest = join(root, name)
  await mkdir(dest, { recursive: true })
  let skipped = files.length - wanted.length
  const used = new Set<string>()
  for (const f of wanted.slice(0, MAX_PACK_FILES)) {
    const st = await stat(f).catch(() => null)
    if (!st || st.size > MAX_FILE_BYTES) {
      skipped++
      continue
    }
    if (kind === 'luts') {
      try {
        parseLutFile(await readFile(f, 'utf8'), f)
      } catch {
        skipped++
        continue
      }
    }
    let fname = safeName(basename(f))
    const ext = extname(fname)
    for (let i = 2; used.has(fname.toLowerCase()); i++) fname = `${basename(fname, ext)} ${i}${ext}`
    used.add(fname.toLowerCase())
    await copyFile(f, join(dest, fname))
  }
  const packs = await listPacks(kind)
  const pack = packs.find((p) => p.name === name)
  if (!pack || !pack.files.length) {
    await rm(dest, { recursive: true, force: true })
    throw new Error('No valid files could be imported')
  }
  return { ...pack, skipped }
}

export async function removePack(kind: LibraryPackKind, name: string): Promise<boolean> {
  const root = packKindDir(kind)
  const dir = normalize(join(root, safeName(name)))
  if (!dir.startsWith(normalize(root) + sep)) return false
  if (!(await stat(dir).catch(() => null))) return false
  await rm(dir, { recursive: true, force: true })
  return true
}

/** A file directly inside one pack of `kind` (validated), or null. */
function packFilePath(kind: LibraryPackKind, pack: string, file: string): string | null {
  if (!pack || !file || /[\\/\0]/.test(pack) || /[\\/\0]/.test(file) || pack.startsWith('.') || file.startsWith('.')) return null
  const root = normalize(packKindDir(kind))
  const p = normalize(join(root, pack, file))
  return p.startsWith(root + sep) && hasExt(kind, p) ? p : null
}

/** Delete one file from a pack (CO-011: one imported LUT). An emptied pack folder is removed too. */
export async function removePackFile(kind: LibraryPackKind, pack: string, file: string): Promise<boolean> {
  const p = packFilePath(kind, pack, file)
  if (!p || !(await stat(p).catch(() => null))) return false
  await rm(p, { force: true })
  const dir = join(packKindDir(kind), pack)
  if (!(await walk(dir)).some((f) => hasExt(kind, f))) await rm(dir, { recursive: true, force: true })
  return true
}

/**
 * Rename one file in a pack (CO-011), keeping its extension. Returns the new
 * file name. Refuses names that are taken or empty.
 */
export async function renamePackFile(kind: LibraryPackKind, pack: string, file: string, newName: string): Promise<string> {
  const from = packFilePath(kind, pack, file)
  if (!from || !(await stat(from).catch(() => null))) throw new Error('That file is no longer in the library')
  const ext = extname(file)
  const raw = newName.trim().replace(new RegExp(`\\${ext}$`, 'i'), '').trim()
  if (!raw) throw new Error('Enter a name')
  const stem = safeName(raw)
  const name = `${stem}${ext}`
  if (name === file) return name
  const to = packFilePath(kind, pack, name)
  if (!to) throw new Error('That name cannot be used')
  if (name.toLowerCase() !== file.toLowerCase() && (await stat(to).catch(() => null))) throw new Error(`“${stem}” already exists in this pack`)
  if (kind === 'luts') {
    // Keep the LUT's stable id (CO-011): make sure it has one, then move it with the file.
    await listPacks('luts')
    await rename(from, to)
    await serial(() => noteRename(normalize(packKindDir('luts')), `${pack}/${file}`, `${pack}/${name}`))
    return name
  }
  await rename(from, to)
  return name
}

/** `user:<pack>/<file>` -> absolute path inside the LUT library (validated). */
export function lutPathForId(id: string): string | null {
  const m = /^user:([^/\\]+)\/([^/\\]+\.(?:cube|3dl))$/i.exec(id)
  if (!m) return null
  const root = normalize(packKindDir('luts'))
  const p = normalize(join(root, m[1], m[2]))
  return p.startsWith(root + sep) ? p : null
}

/**
 * Library path of a LUT reference: a stable id (`user:#<uuid>`, CO-011), or an
 * older path id (`user:<pack>/<file>`) followed through later renames.
 */
export async function lutFileForId(id: string): Promise<string | null> {
  const root = normalize(packKindDir('luts'))
  if (isStableLutId(id)) {
    let e = await lutEntry(root, id)
    if (!e || !(await exists(join(root, e.rel)))) {
      await listPacks('luts') // renamed or re-imported outside the app: match by content
      e = await lutEntry(root, id)
    }
    return e ? lutPathForId(`user:${e.rel}`) : null
  }
  const p = lutPathForId(id)
  if (!p || (await exists(p))) return p
  const m = await relForLegacy(root, id.slice('user:'.length))
  return m ? lutPathForId(`user:${m.rel}`) : p
}

/** Stable id for a path id (`user:<pack>/<file>`), or null if that LUT isn't in the library. */
export async function stableIdForLegacy(id: string): Promise<string | null> {
  if (isStableLutId(id) || !lutPathForId(id)) return null
  const root = normalize(packKindDir('luts'))
  let m = await relForLegacy(root, id.slice('user:'.length))
  if (!m && (await exists(lutPathForId(id)!))) {
    await listPacks('luts')
    m = await relForLegacy(root, id.slice('user:'.length))
  }
  return m ? stableLutId(m.id) : null
}

/** Rewrite path LUT ids in `project` (top level + compound clips) to stable ids. Returns how many changed. */
export async function migrateLutRefs(project: Pick<Project, 'clips' | 'sequences'>): Promise<number> {
  const legacy = new Set<string>()
  forEachLutRef(project, (r) => {
    if (r.presetId.startsWith('user:') && !isStableLutId(r.presetId) && lutPathForId(r.presetId)) legacy.add(r.presetId)
  })
  if (!legacy.size) return 0
  const map = new Map<string, string>()
  for (const id of legacy) {
    const s = await stableIdForLegacy(id).catch(() => null)
    if (s) map.set(id, s)
  }
  let n = 0
  forEachLutRef(project, (r) => {
    const s = map.get(r.presetId)
    if (s) {
      r.presetId = s
      n++
    }
  })
  return n
}

export async function readLut(id: string): Promise<string> {
  const p = isStableLutId(id) || id.startsWith('user:') ? await lutFileForId(id) : null
  if (!p) throw new Error(isStableLutId(id) ? 'LUT file not found in the library' : 'Invalid LUT reference')
  const st = await stat(p).catch(() => null)
  if (!st) throw new Error('LUT file not found in the library')
  if (st.size > 64 * 1024 * 1024) throw new Error('LUT file too large')
  return readFile(p, 'utf8')
}

/** Make library folders readable by the renderer (clmedia://) and register pack files for probing. */
export async function exposeLibrary(): Promise<void> {
  allowGeneratedRoot(cacheSubdir('library-sounds'))
  allowGeneratedRoot(cacheSubdir('library-stickers'))
  allowGeneratedRoot(libraryRoot())
}

export async function registerPackFiles(packs: PackInfo[]): Promise<void> {
  await registerPaths(packs.flatMap((p) => p.files.map((f) => f.path)).filter((p) => !/\.(cube|3dl)$/i.test(p)))
}
