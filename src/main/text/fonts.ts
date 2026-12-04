/**
 * Lists locally installed font families by scanning the standard font folders
 * and reading each font's `name` table. Purely local and read-only; the
 * renderer draws with these families through Chromium, which uses the same
 * installed fonts, so preview and export match.
 */
import { open, readdir, type FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, join } from 'node:path'

const FONT_EXT = new Set(['.ttf', '.otf', '.ttc', '.otc'])

export function fontDirectories(platform = process.platform, home = homedir()): string[] {
  if (platform === 'darwin')
    return ['/System/Library/Fonts', '/System/Library/Fonts/Supplemental', '/Library/Fonts', join(home, 'Library/Fonts')]
  if (platform === 'win32') return [join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts'), join(process.env.LOCALAPPDATA ?? '', 'Microsoft\\Windows\\Fonts')]
  return ['/usr/share/fonts', '/usr/local/share/fonts', join(home, '.fonts'), join(home, '.local/share/fonts')]
}

async function readAt(fh: FileHandle, offset: number, length: number): Promise<Buffer> {
  const buf = Buffer.alloc(length)
  const { bytesRead } = await fh.read(buf, 0, length, offset)
  return buf.subarray(0, bytesRead)
}

function decodeName(platformId: number, raw: Buffer): string {
  if (platformId === 0 || platformId === 3) {
    // UTF-16BE
    const swapped = Buffer.alloc(raw.length - (raw.length % 2))
    for (let i = 0; i + 1 < raw.length; i += 2) {
      swapped[i] = raw[i + 1]
      swapped[i + 1] = raw[i]
    }
    return swapped.toString('utf16le')
  }
  return raw.toString('latin1')
}

/** Family name of the font whose offset table starts at `base`. */
async function familyAt(fh: FileHandle, base: number): Promise<string | null> {
  const head = await readAt(fh, base, 12)
  if (head.length < 12) return null
  const numTables = head.readUInt16BE(4)
  if (numTables === 0 || numTables > 512) return null
  const dir = await readAt(fh, base + 12, numTables * 16)
  let nameOffset = -1
  let nameLength = 0
  for (let i = 0; i + 16 <= dir.length; i += 16) {
    if (dir.toString('latin1', i, i + 4) === 'name') {
      nameOffset = dir.readUInt32BE(i + 8)
      nameLength = dir.readUInt32BE(i + 12)
    }
  }
  if (nameOffset < 0 || nameLength < 6 || nameLength > 4 * 1024 * 1024) return null
  const name = await readAt(fh, nameOffset, nameLength)
  if (name.length < 6) return null
  const count = name.readUInt16BE(2)
  const strings = name.readUInt16BE(4)
  // Best candidate: typographic family (16) over legacy family (1); prefer English Windows names.
  let best: { score: number; value: string } | null = null
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12
    if (r + 12 > name.length) break
    const platformId = name.readUInt16BE(r)
    const languageId = name.readUInt16BE(r + 4)
    const nameId = name.readUInt16BE(r + 6)
    const len = name.readUInt16BE(r + 8)
    const off = name.readUInt16BE(r + 10)
    if (nameId !== 1 && nameId !== 16) continue
    const start = strings + off
    if (start + len > name.length) continue
    const value = decodeName(platformId, name.subarray(start, start + len)).replace(/\0/g, '').trim()
    if (!value) continue
    const english = (platformId === 3 && languageId === 0x409) || (platformId === 1 && languageId === 0)
    const score = (nameId === 16 ? 10 : 0) + (english ? 5 : 0) + (platformId === 3 ? 1 : 0)
    if (!best || score > best.score) best = { score, value }
  }
  return best?.value ?? null
}

/** Family names inside one font file (several for .ttc collections). */
export async function readFontFamilies(path: string): Promise<string[]> {
  let fh: FileHandle | null = null
  try {
    fh = await open(path, 'r')
    const head = await readAt(fh, 0, 12)
    if (head.length < 12) return []
    if (head.toString('latin1', 0, 4) === 'ttcf') {
      const n = Math.min(head.readUInt32BE(8), 64)
      const offsets = await readAt(fh, 12, n * 4)
      const out: string[] = []
      for (let i = 0; i + 4 <= offsets.length; i += 4) {
        const f = await familyAt(fh, offsets.readUInt32BE(i))
        if (f) out.push(f)
      }
      return out
    }
    const f = await familyAt(fh, 0)
    return f ? [f] : []
  } catch {
    return []
  } finally {
    await fh?.close()
  }
}

async function walk(dir: string, depth: number, out: string[]): Promise<void> {
  if (depth < 0 || out.length > 20000) return
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) await walk(p, depth - 1, out)
    else if (e.isFile() && FONT_EXT.has(extname(e.name).toLowerCase())) out.push(p)
  }
}

let cache: Promise<string[]> | null = null

/** Sorted, de-duplicated installed font families (cached for the app session). */
export function listFontFamilies(customDirs?: string[]): Promise<string[]> {
  const dirs = customDirs ?? fontDirectories()
  const run = async () => {
    const files: string[] = []
    for (const d of dirs) await walk(d, 4, files)
    const families = new Set<string>()
    // Read in small batches to bound open file handles.
    for (let i = 0; i < files.length; i += 32) {
      const names = await Promise.all(files.slice(i, i + 32).map(readFontFamilies))
      for (const list of names) for (const n of list) if (!n.startsWith('.')) families.add(n)
    }
    return [...families].sort((a, b) => a.localeCompare(b))
  }
  if (customDirs) return run()
  cache ??= run()
  return cache
}
