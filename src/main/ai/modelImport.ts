/**
 * AI-040: install a model from a folder on disk, without the network (a Mac
 * that is offline, or files copied from another Mac / a USB stick).
 *
 *  - Direct-download models (ONNX files from GitHub releases): every file of
 *    the catalog entry must be in the folder (any depth ≤ 3) with exactly the
 *    pinned size and SHA-256; archives are unpacked like after a download.
 *  - transformers.js models (a model repository folder): the folder must hold
 *    config.json and the ONNX files the app loads (onnx/<name><dtype suffix>.onnx).
 *    If it carries a checksum list (`SHA256SUMS`, `*.sha256`, or the
 *    `creatorland-model.json` written next to every install), every listed file
 *    must match it; otherwise the checksums are recorded at install, like a download.
 *
 * Files are copied into a temporary folder inside the models folder, checked
 * there, then moved into place, and only then is the "installed" marker
 * written (with every file's SHA-256), so Verify works afterwards.
 */
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import type { AiModelId } from '../../shared/ai'
import { installedInfo, markInstalled, modelDir, modelSpec, modelsDir, sha256File, type ModelSpec } from './models'
import { extractTarGz } from './tarGz'

export interface ImportedModel {
  id: AiModelId
  files: number
  /** 'pinned' = matched the published checksums; 'manifest' = matched the folder's checksum list; 'recorded' = none to check against (recorded now). */
  checked: 'pinned' | 'manifest' | 'recorded'
}

/** transformers.js file-name suffix for a dtype. */
const DTYPE_SUFFIX: Record<string, string> = { fp32: '', fp16: '_fp16', q8: '_quantized', int8: '_int8', uint8: '_uint8', q4: '_q4', q4f16: '_q4f16', bnb4: '_bnb4' }

/** Files a transformers.js model folder must hold (relative, '/'-separated); `anyOnnx` = at least one onnx/*<suffix>.onnx. */
export function requiredRepoFiles(s: ModelSpec): { files: string[]; anyOnnxSuffix: string | null } {
  if (typeof s.dtype === 'string') return { files: ['config.json'], anyOnnxSuffix: DTYPE_SUFFIX[s.dtype] ?? '' }
  return { files: ['config.json', ...Object.entries(s.dtype).map(([name, d]) => `onnx/${name}${DTYPE_SUFFIX[d] ?? ''}.onnx`)], anyOnnxSuffix: null }
}

async function walk(dir: string, depth = 0, out: string[] = []): Promise<string[]> {
  if (depth > 3 || out.length > 5000) return out
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name)
    if (e.isDirectory() && !e.name.startsWith('.')) await walk(p, depth + 1, out)
    else if (e.isFile()) out.push(p)
  }
  return out
}

const exists = async (p: string) => !!(await stat(p).catch(() => null))

/** Checksums listed in the folder: relative path (or bare file name) -> sha256. */
async function folderManifest(dir: string): Promise<Map<string, string> | null> {
  const out = new Map<string, string>()
  try {
    const j = JSON.parse(await readFile(join(dir, 'creatorland-model.json'), 'utf8')) as { files?: Record<string, string> }
    for (const [k, v] of Object.entries(j.files ?? {})) if (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v)) out.set(k, v.toLowerCase())
  } catch {
    /* none */
  }
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (f !== 'SHA256SUMS' && !f.endsWith('.sha256')) continue
    for (const line of (await readFile(join(dir, f), 'utf8').catch(() => '')).split(/\r?\n/)) {
      const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
      if (m) out.set(m[2].replace(/^\.\//, ''), m[1].toLowerCase())
    }
  }
  return out.size ? out : null
}

/** The model repository folder inside a picked folder: itself, `<repo>` or `<repo name>` under it. */
async function repoRoot(src: string, s: ModelSpec): Promise<string | null> {
  for (const c of [src, join(src, ...s.repo.split('/')), join(src, s.repo.split('/').pop()!)]) if (await exists(join(c, 'config.json'))) return c
  return null
}

/** Install `id` from the folder `src`. Throws with a message the user can act on. */
export async function importModelFromFolder(id: AiModelId, src: string): Promise<ImportedModel> {
  const s = modelSpec(id)
  const st = await stat(src).catch(() => null)
  if (!st?.isDirectory()) throw new Error('Choose the folder that holds the model files')
  const dest = modelDir(id)
  const tmp = join(modelsDir(), '.importing', `${id}-${process.pid}-${Date.now()}`)
  await rm(tmp, { recursive: true, force: true })
  await mkdir(tmp, { recursive: true })
  try {
    let checked: ImportedModel['checked']
    let count = 0
    if (s.files) {
      const all = await walk(src)
      for (const f of s.files) {
        const candidates = all.filter((p) => basename(p) === f.name)
        if (!candidates.length) throw new Error(`${f.name} is not in that folder`)
        let ok: string | null = null
        for (const c of candidates) {
          if ((await stat(c)).size !== f.bytes) continue
          if ((await sha256File(c)) === f.sha256) {
            ok = c
            break
          }
        }
        if (!ok) throw new Error(`${f.name} in that folder is not the published file (size or SHA-256 checksum differs)`)
        await copyFile(ok, join(tmp, f.name))
        if (f.extract) await extractTarGz(join(tmp, f.name), tmp, f.extract)
        count++
      }
      checked = 'pinned'
    } else {
      const root = await repoRoot(src, s)
      if (!root) throw new Error(`That folder is not a ${s.label} model folder (config.json not found)`)
      const need = requiredRepoFiles(s)
      for (const f of need.files) if (!(await exists(join(root, ...f.split('/'))))) throw new Error(`${f} is missing from that folder`)
      if (need.anyOnnxSuffix !== null) {
        const onnx = (await readdir(join(root, 'onnx')).catch(() => [] as string[])).filter((f) => f.endsWith(`${need.anyOnnxSuffix}.onnx`) && (need.anyOnnxSuffix || !/_(fp16|quantized|int8|uint8|q4|q4f16|bnb4)\.onnx$/.test(f)))
        if (!onnx.length) throw new Error('The ONNX model file is missing from that folder (onnx/…)')
      }
      const manifest = await folderManifest(root)
      await cp(root, tmp, { recursive: true, filter: (p) => !basename(p).startsWith('.') })
      const files = (await walk(tmp)).map((p) => relative(tmp, p).split(sep).join('/'))
      if (manifest) {
        let matched = 0
        for (const rel of files) {
          const want = manifest.get(rel) ?? manifest.get(basename(rel))
          if (!want) continue
          if ((await sha256File(join(tmp, ...rel.split('/')))) !== want) throw new Error(`${rel} does not match the folder's checksum list (damaged copy?)`)
          matched++
        }
        for (const rel of manifest.keys()) if (rel.includes('/') && !files.includes(rel)) throw new Error(`${rel} is listed in the checksum list but missing`)
        if (!matched) throw new Error("The folder's checksum list names none of its files")
        checked = 'manifest'
      } else checked = 'recorded'
      count = files.length
    }
    // Move into place (replacing a damaged earlier install), then mark installed.
    await rm(dest, { recursive: true, force: true })
    await mkdir(join(dest, '..'), { recursive: true })
    await rename(tmp, dest)
    await markInstalled(id)
    // A checksum list next to the model, so the folder can be copied to another Mac and imported there.
    const info = (await installedInfo(id)) as { files?: Record<string, string> } | null
    if (!s.files && info?.files) await writeFile(join(dest, 'creatorland-model.json'), JSON.stringify({ id, repo: s.repo, files: info.files }, null, 1)).catch(() => undefined)
    return { id, files: count, checked }
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  }
}
