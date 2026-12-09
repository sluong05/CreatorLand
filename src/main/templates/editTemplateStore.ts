/**
 * Edit templates on disk: one `<id>.cltemplate` JSON file per template in
 * ~/Movies/CreatorLand/Templates/Edit Templates (next to the project templates),
 * so they can be backed up or copied to another Mac. Every file is validated
 * with the core parser on read and write.
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseEditTemplate, type EditTemplate } from '../../core/templates/editTemplates'

export const EDIT_TEMPLATE_EXT = 'cltemplate'
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_TEMPLATES = 500

export class EditTemplateStore {
  constructor(readonly dir: string) {}

  private file(id: string): string {
    if (!/^[\w-]{1,64}$/.test(id)) throw new Error('Invalid template id')
    return join(this.dir, `${id}.${EDIT_TEMPLATE_EXT}`)
  }

  private async read(path: string): Promise<EditTemplate | null> {
    try {
      const st = await stat(path)
      if (!st.isFile() || st.size > MAX_FILE_BYTES) return null
      return parseEditTemplate(JSON.parse(await readFile(path, 'utf8')))
    } catch {
      return null
    }
  }

  /** All readable templates, newest first. Damaged files are skipped. */
  async list(): Promise<EditTemplate[]> {
    const names = await readdir(this.dir).catch(() => [] as string[])
    const out: EditTemplate[] = []
    for (const n of names) {
      if (!n.toLowerCase().endsWith(`.${EDIT_TEMPLATE_EXT}`)) continue
      const t = await this.read(join(this.dir, n))
      // The file name is the id (a copied file keeps working even if its inner id differs).
      if (t) out.push({ ...t, id: n.slice(0, -(EDIT_TEMPLATE_EXT.length + 1)) })
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async get(id: string): Promise<EditTemplate | null> {
    return this.read(this.file(id))
  }

  /** Insert or replace (by id). Returns the stored, validated template. */
  async save(input: unknown): Promise<EditTemplate> {
    const tpl = parseEditTemplate(input)
    if (!tpl) throw new Error('That is not a valid template')
    const path = this.file(tpl.id)
    const exists = await stat(path).then(() => true, () => false)
    if (!exists && (await this.list()).length >= MAX_TEMPLATES) throw new Error(`You can keep up to ${MAX_TEMPLATES} templates`)
    const body = JSON.stringify(tpl)
    if (body.length > MAX_FILE_BYTES) throw new Error('Template is too large')
    await mkdir(this.dir, { recursive: true })
    const tmp = `${path}.tmp`
    await writeFile(tmp, body, 'utf8')
    await rename(tmp, path)
    return tpl
  }

  async rename(id: unknown, name: unknown): Promise<EditTemplate> {
    if (typeof id !== 'string' || typeof name !== 'string' || !name.trim()) throw new Error('Invalid name')
    const t = await this.get(id)
    if (!t) throw new Error('Template not found')
    return this.save({ ...t, name: name.trim().slice(0, 120) })
  }

  async remove(id: unknown): Promise<boolean> {
    if (typeof id !== 'string') return false
    const path = this.file(id)
    if (!(await stat(path).then(() => true, () => false))) return false
    await rm(path)
    return true
  }
}
