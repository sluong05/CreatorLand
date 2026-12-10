/**
 * The user's saved text and caption styles (TP-012 / TP-013), one JSON file in
 * the app data folder beside text-templates.json, so they work in every
 * project. Entries are re-validated with the core parser on read and write.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { normalizeSavedStyle, type SavedTextStyle } from '../../core/text/textLook'

const MAX_STYLES = 300
const MAX_FILE_BYTES = 4 * 1024 * 1024

export class TextStyleStore {
  constructor(private readonly file: string) {}

  static inDir(dir: string): TextStyleStore {
    return new TextStyleStore(join(dir, 'text-styles.json'))
  }

  async list(): Promise<SavedTextStyle[]> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return []
    }
    if (raw.length > MAX_FILE_BYTES) return []
    try {
      const data = JSON.parse(raw) as { styles?: unknown[] }
      return (Array.isArray(data.styles) ? data.styles : []).map(normalizeSavedStyle).filter((s): s is SavedTextStyle => !!s)
    } catch {
      return []
    }
  }

  private async write(styles: SavedTextStyle[]): Promise<void> {
    const body = JSON.stringify({ version: 1, styles }, null, 1)
    if (body.length > MAX_FILE_BYTES) throw new Error('Style library is too large')
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, body, 'utf8')
    await rename(tmp, this.file)
  }

  /** Insert or replace (by id). Returns the stored, validated style. */
  async save(input: unknown): Promise<SavedTextStyle> {
    const s = normalizeSavedStyle(input)
    if (!s) throw new Error('That is not a valid text style')
    const all = (await this.list()).filter((x) => x.id !== s.id)
    if (all.length >= MAX_STYLES) throw new Error(`You can keep up to ${MAX_STYLES} styles`)
    const stored = { ...s, createdAt: s.createdAt || Date.now() }
    await this.write([...all, stored])
    return stored
  }

  async remove(id: unknown): Promise<boolean> {
    if (typeof id !== 'string') return false
    const all = await this.list()
    const next = all.filter((s) => s.id !== id)
    if (next.length === all.length) return false
    await this.write(next)
    return true
  }
}
