/**
 * User fonts (TX-006): .ttf / .otf files the user imports are copied into
 * ~/Movies/CreatorLand/Library/Fonts. The renderer (preview and the export
 * worker) loads them with FontFace from the bytes read here, so text drawn
 * with them is identical in the preview and the export.
 */
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { readFontFamilies } from './fonts'

export const USER_FONT_EXT = new Set(['.ttf', '.otf'])
export const MAX_FONT_BYTES = 50 * 1024 * 1024

export interface UserFontEntry {
  family: string
  /** File name inside the fonts folder. */
  file: string
}

function cleanName(name: string): string {
  return name.replace(/[\\/:*?"<>|\0]/g, '_').replace(/^\.+/, '') || 'font'
}

/** Every family of every font file in `dir` (missing folder = none). */
export async function listUserFonts(dir: string): Promise<UserFontEntry[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: UserFontEntry[] = []
  for (const file of names.sort()) {
    if (!USER_FONT_EXT.has(extname(file).toLowerCase())) continue
    for (const family of await readFontFamilies(join(dir, file))) if (!family.startsWith('.')) out.push({ family, file })
  }
  return out
}

/**
 * Copy one font file into `dir`. Rejects non-font files and files without a
 * family name. An identical file already there is reused; a different file
 * with the same name gets a numbered name.
 */
export async function importUserFont(dir: string, src: string): Promise<UserFontEntry[]> {
  const ext = extname(src).toLowerCase()
  if (!USER_FONT_EXT.has(ext)) throw new Error(`${basename(src)} is not a .ttf or .otf font`)
  const st = await stat(src)
  if (!st.isFile() || st.size > MAX_FONT_BYTES) throw new Error(`${basename(src)} is too large for a font`)
  const families = await readFontFamilies(src)
  if (!families.length) throw new Error(`${basename(src)} has no font name (not a valid font file)`)
  await mkdir(dir, { recursive: true })
  const stem = cleanName(basename(src, extname(src)))
  const bytes = await readFile(src)
  let file = `${stem}${ext}`
  for (let i = 2; i < 1000; i++) {
    let existing: Buffer | null = null
    try {
      existing = await readFile(join(dir, file))
    } catch {
      existing = null
    }
    if (!existing || existing.equals(bytes)) break
    file = `${stem} ${i}${ext}`
  }
  await copyFile(src, join(dir, file))
  return families.map((family) => ({ family, file }))
}

/** Bytes of a font in `dir` (the name must be a plain file name of a font in that folder). */
export async function readUserFont(dir: string, file: string): Promise<Uint8Array> {
  if (typeof file !== 'string' || file !== basename(file) || !USER_FONT_EXT.has(extname(file).toLowerCase())) throw new Error('Invalid font name')
  const buf = await readFile(join(dir, file))
  if (buf.length > MAX_FONT_BYTES) throw new Error('Font too large')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
