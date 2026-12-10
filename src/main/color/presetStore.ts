/**
 * The user's saved colour presets ("My presets"), one JSON file in the app
 * data folder so they are reusable across projects (same pattern as the text
 * template store). Every preset is re-validated with the core parser on read
 * and write.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { MAX_PRESET_NAME, parseColorPreset, type ColorPreset } from '../../core/effects/colorPresets'

const MAX_PRESETS = 500
const MAX_FILE_BYTES = 10 * 1024 * 1024

export class ColorPresetStore {
  constructor(private readonly file: string) {}

  static inDir(dir: string): ColorPresetStore {
    return new ColorPresetStore(join(dir, 'color-presets.json'))
  }

  async list(): Promise<ColorPreset[]> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return []
    }
    if (raw.length > MAX_FILE_BYTES) return []
    try {
      const data = JSON.parse(raw) as { presets?: unknown[] }
      return (Array.isArray(data.presets) ? data.presets : []).map(parseColorPreset).filter((p): p is ColorPreset => !!p)
    } catch {
      return []
    }
  }

  private async write(presets: ColorPreset[]): Promise<void> {
    const body = JSON.stringify({ version: 1, presets }, null, 1)
    if (body.length > MAX_FILE_BYTES) throw new Error('Preset library is too large')
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, body, 'utf8')
    await rename(tmp, this.file)
  }

  /** Insert or replace (by id). Returns the stored, validated preset. */
  async save(input: unknown): Promise<ColorPreset> {
    const p = parseColorPreset(input)
    if (!p) throw new Error('That is not a valid colour preset')
    const all = (await this.list()).filter((x) => x.id !== p.id)
    if (all.length >= MAX_PRESETS) throw new Error(`You can keep up to ${MAX_PRESETS} presets`)
    const stored = { ...p, createdAt: p.createdAt ?? new Date().toISOString() }
    await this.write([...all, stored])
    return stored
  }

  async rename(id: unknown, name: unknown): Promise<ColorPreset> {
    const n = typeof name === 'string' ? name.trim().slice(0, MAX_PRESET_NAME) : ''
    if (!n) throw new Error('Enter a name')
    const all = await this.list()
    const i = all.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('Preset not found')
    all[i] = { ...all[i], name: n }
    await this.write(all)
    return all[i]
  }

  async remove(id: unknown): Promise<boolean> {
    if (typeof id !== 'string') return false
    const all = await this.list()
    const next = all.filter((x) => x.id !== id)
    if (next.length === all.length) return false
    await this.write(next)
    return true
  }
}
