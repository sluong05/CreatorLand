/**
 * Template packs (TP-023): one `.cltemplatepack` file holding an edit template
 * and copies of the media it uses, so it can be moved to another Mac.
 *
 * Format (simple, streamable, no size limits beyond the disk):
 *   "CLTPACK1\n"                     9 bytes magic
 *   header length                    8 bytes, big-endian unsigned
 *   header JSON (UTF-8)              { format, version, template, files: [{ name, size }] }
 *   file bytes, in `files` order
 * Inside `template`, every media path is replaced by `pack:<name>`; import puts
 * the files in `<edit templates folder>/Media/<template id>/` and points the
 * media there. Media missing when exporting is left out (it imports as offline).
 */
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { cloneModel, createId } from '../../core/model/ids'
import { parseEditTemplate, type EditTemplate } from '../../core/templates/editTemplates'
import { safeName } from '../library/library'

export const TEMPLATE_PACK_EXT = 'cltemplatepack'
const MAGIC = Buffer.from('CLTPACK1\n', 'utf8')
const PACK_FORMAT = 'creatorland-template-pack'
const MAX_HEADER = 32 * 1024 * 1024
const MAX_FILES = 2000

interface PackHeader {
  format: typeof PACK_FORMAT
  version: 1
  template: unknown
  files: { name: string; size: number }[]
}

/** Write `tpl` and its media to `dest`. Returns how many media files were included / left out. */
export async function writeTemplatePack(dest: string, tpl: EditTemplate): Promise<{ files: number; missing: number }> {
  const copy = cloneModel(tpl)
  const files: { name: string; size: number; path: string }[] = []
  const byPath = new Map<string, string>()
  let missing = 0
  for (const m of Object.values(copy.project.media)) {
    let name = byPath.get(m.path)
    if (!name) {
      const st = await stat(m.path).catch(() => null)
      if (!st?.isFile()) {
        missing++
        continue
      }
      name = `${files.length + 1}-${safeName(basename(m.path))}`
      byPath.set(m.path, name)
      files.push({ name, size: st.size, path: m.path })
    }
    m.path = `pack:${name}`
    delete m.relativePath
    delete m.proxyPath
    delete m.reversedPath
    delete m.convertedPath
    delete m.derived
  }
  const header: PackHeader = { format: PACK_FORMAT, version: 1, template: copy, files: files.map(({ name, size }) => ({ name, size })) }
  const json = Buffer.from(JSON.stringify(header), 'utf8')
  const len = Buffer.alloc(8)
  len.writeBigUInt64BE(BigInt(json.length))
  const tmp = `${dest}.partial`
  const out = createWriteStream(tmp)
  try {
    await new Promise<void>((res, rej) => out.write(Buffer.concat([MAGIC, len, json]), (e) => (e ? rej(e) : res())))
    for (const f of files) await pipeline(createReadStream(f.path), out, { end: false })
    await new Promise<void>((res, rej) => out.end((e?: Error | null) => (e ? rej(e) : res())))
    await rename(tmp, dest)
  } catch (e) {
    out.destroy()
    await rm(tmp, { force: true })
    throw e
  }
  return { files: files.length, missing }
}

/**
 * Read a pack: media go to `mediaRoot/<new template id>/`, and the returned
 * template points at them. `taken(id)` says whether an id is already used (a
 * new id is made then). Throws on a damaged or foreign file.
 */
export async function readTemplatePack(src: string, mediaRoot: string, taken: (id: string) => boolean): Promise<EditTemplate> {
  const fh = await open(src, 'r')
  let header: PackHeader
  let offset: number
  try {
    const head = Buffer.alloc(MAGIC.length + 8)
    await fh.read(head, 0, head.length, 0)
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('That is not a CreatorLand template pack')
    const n = Number(head.readBigUInt64BE(MAGIC.length))
    if (!n || n > MAX_HEADER) throw new Error('The template pack is damaged')
    const json = Buffer.alloc(n)
    const { bytesRead } = await fh.read(json, 0, n, head.length)
    if (bytesRead !== n) throw new Error('The template pack is damaged')
    header = JSON.parse(json.toString('utf8')) as PackHeader
    offset = head.length + n
  } finally {
    await fh.close()
  }
  if (header?.format !== PACK_FORMAT || !Array.isArray(header.files) || header.files.length > MAX_FILES) throw new Error('That is not a CreatorLand template pack')
  const size = (await stat(src)).size
  const total = header.files.reduce((a, f) => a + (Number.isSafeInteger(f?.size) && f.size >= 0 ? f.size : NaN), 0)
  if (!Number.isFinite(total) || offset + total !== size) throw new Error('The template pack is incomplete or damaged')

  const raw = header.template as Record<string, unknown>
  const id = typeof raw?.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) && !taken(raw.id) ? raw.id : createId('etp')
  const dir = join(mediaRoot, id)
  await mkdir(dir, { recursive: true })
  const where = new Map<string, string>()
  try {
    for (const f of header.files) {
      const name = safeName(String(f.name))
      const dest = join(dir, name)
      if (f.size > 0) await pipeline(createReadStream(src, { start: offset, end: offset + f.size - 1 }), createWriteStream(dest))
      else await (await open(dest, 'w')).close()
      offset += f.size
      where.set(String(f.name), dest)
    }
    // Point media at the unpacked files (media left out at export stay offline at a harmless path).
    const project = (raw?.project ?? {}) as { media?: Record<string, { path?: unknown }> }
    for (const m of Object.values(project.media ?? {})) {
      const p = typeof m?.path === 'string' ? m.path : ''
      m.path = p.startsWith('pack:') ? (where.get(p.slice(5)) ?? join(dir, safeName(p.slice(5)))) : join(dir, safeName(basename(p) || 'missing'))
    }
    const tpl = parseEditTemplate({ ...raw, id })
    if (!tpl) throw new Error('The template in that pack could not be read')
    return tpl
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
}
