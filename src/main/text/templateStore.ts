/**
 * The user's saved text/graphic templates, stored as one JSON file in the app
 * data folder so they are reusable across projects. Every template is
 * re-validated with the core parser on read and write.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseTemplate, type GraphicTemplate } from '../../core/text/templates'

const MAX_TEMPLATES = 500
const MAX_FILE_BYTES = 20 * 1024 * 1024

export class TemplateStore {
  constructor(private readonly file: string) {}

  static inDir(dir: string): TemplateStore {
    return new TemplateStore(join(dir, 'text-templates.json'))
  }

  async list(): Promise<GraphicTemplate[]> {
    let raw: string
    try {
      raw = await readFile(this.file, 'utf8')
    } catch {
      return []
    }
    if (raw.length > MAX_FILE_BYTES) return []
    try {
      const data = JSON.parse(raw) as { templates?: unknown[] }
      return (Array.isArray(data.templates) ? data.templates : []).map(parseTemplate).filter((t): t is GraphicTemplate => !!t)
    } catch {
      return []
    }
  }

  private async write(templates: GraphicTemplate[]): Promise<void> {
    const body = JSON.stringify({ version: 1, templates }, null, 1)
    if (body.length > MAX_FILE_BYTES) throw new Error('Template library is too large')
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, body, 'utf8')
    await rename(tmp, this.file)
  }

  /** Insert or replace (by id). Returns the stored, validated template. */
  async save(input: unknown): Promise<GraphicTemplate> {
    const tpl = parseTemplate(input)
    if (!tpl) throw new Error('That is not a valid template')
    const all = (await this.list()).filter((t) => t.id !== tpl.id)
    if (all.length >= MAX_TEMPLATES) throw new Error(`You can keep up to ${MAX_TEMPLATES} templates`)
    const stored = { ...tpl, createdAt: tpl.createdAt ?? new Date().toISOString() }
    await this.write([...all, stored])
    return stored
  }

  async remove(id: unknown): Promise<boolean> {
    if (typeof id !== 'string') return false
    const all = await this.list()
    const next = all.filter((t) => t.id !== id)
    if (next.length === all.length) return false
    await this.write(next)
    return true
  }
}
