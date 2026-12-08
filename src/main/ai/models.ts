/**
 * Catalog and on-disk state of the OPTIONAL AI models.
 *
 * Models are never bundled and never fetched implicitly: the user starts a
 * download from the AI panel (each entry shows size and license), and only the
 * download job is allowed to use the network. Files are stored by
 * transformers.js under `<modelsDir>/<repo>/...`; a marker file records a
 * completed download so a half-finished one never counts as installed.
 */
import { mkdirSync } from 'node:fs'
import { readdir, rm, stat, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AiModelId, AiModelInfo } from '../../shared/ai'
import { stateDir } from '../services/appPaths'

export interface ModelSpec {
  id: AiModelId
  purpose: 'speech' | 'cutout'
  label: string
  description: string
  sizeMb: number
  license: string
  repo: string
  /** transformers.js dtype per ONNX file (keeps downloads small without hurting quality much). */
  dtype: Record<string, string> | string
}

export const MODEL_SPECS: readonly ModelSpec[] = [
  {
    id: 'whisper-tiny',
    purpose: 'speech',
    label: 'Speech: Whisper Tiny',
    description: 'Fastest captions, ~100 languages. Good for clear speech; makes more mistakes than Base.',
    sizeMb: 75,
    license: 'MIT (OpenAI Whisper)',
    repo: 'onnx-community/whisper-tiny_timestamped',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }
  },
  {
    id: 'whisper-base',
    purpose: 'speech',
    label: 'Speech: Whisper Base (recommended)',
    description: 'Balanced speed and accuracy for auto captions, ~100 languages.',
    sizeMb: 140,
    license: 'MIT (OpenAI Whisper)',
    repo: 'onnx-community/whisper-base_timestamped',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }
  },
  {
    id: 'whisper-small',
    purpose: 'speech',
    label: 'Speech: Whisper Small',
    description: 'Most accurate captions here, about 3x slower than Base.',
    sizeMb: 510,
    license: 'MIT (OpenAI Whisper)',
    repo: 'onnx-community/whisper-small_timestamped',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }
  },
  {
    id: 'modnet',
    purpose: 'cutout',
    label: 'Person cutout: MODNet',
    description: 'Removes the background behind people in videos and photos, and finds the person for auto reframe.',
    sizeMb: 26,
    license: 'Apache-2.0',
    repo: 'Xenova/modnet',
    dtype: 'fp32'
  }
]

export function modelSpec(id: unknown): ModelSpec {
  const s = MODEL_SPECS.find((m) => m.id === id)
  if (!s) throw new Error('Unknown model')
  return s
}

/** `<userData>/Models` (CREATORLAND_MODELS overrides, for tests). Not a cache: clearing caches keeps models. */
export function modelsDir(): string {
  const dir = process.env.CREATORLAND_MODELS || stateDir('Models')
  mkdirSync(dir, { recursive: true })
  return dir
}

function markerPath(id: AiModelId): string {
  return join(modelsDir(), '.installed', `${id}.json`)
}

async function dirSize(dir: string): Promise<number> {
  let total = 0
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) total += await dirSize(p)
    else if (e.isFile()) total += (await stat(p).catch(() => ({ size: 0 }))).size
  }
  return total
}

/**
 * Repository the installed files came from (the marker records it). Speech
 * models moved to the "_timestamped" exports for word timing; an install of the
 * older repo keeps working from its own files.
 */
export async function installedRepo(id: AiModelId): Promise<string> {
  const info = (await installedInfo(id)) as { repo?: string } | null
  return typeof info?.repo === 'string' && info.repo ? info.repo : modelSpec(id).repo
}

export async function isInstalled(id: AiModelId): Promise<boolean> {
  return !!(await stat(markerPath(id)).catch(() => null))
}

export async function listModels(): Promise<AiModelInfo[]> {
  const out: AiModelInfo[] = []
  for (const s of MODEL_SPECS) {
    const installed = await isInstalled(s.id)
    const repo = installed ? await installedRepo(s.id) : s.repo
    out.push({
      id: s.id,
      purpose: s.purpose,
      label: s.label,
      description: s.description,
      sizeMb: s.sizeMb,
      license: s.license,
      repo: s.repo,
      installed,
      ...(installed && repo !== s.repo ? { outdated: true } : {}),
      ...(installed ? { bytesOnDisk: await dirSize(join(modelsDir(), ...repo.split('/'))) } : {})
    })
  }
  return out
}

export async function markInstalled(id: AiModelId): Promise<void> {
  mkdirSync(join(modelsDir(), '.installed'), { recursive: true })
  await writeFile(markerPath(id), JSON.stringify({ id, repo: modelSpec(id).repo, installedAt: new Date().toISOString() }))
}

export async function installedInfo(id: AiModelId): Promise<{ installedAt: string } | null> {
  try {
    return JSON.parse(await readFile(markerPath(id), 'utf8'))
  } catch {
    return null
  }
}

/** Remove a model's files and its marker. */
export async function deleteModel(id: AiModelId): Promise<void> {
  const s = modelSpec(id)
  const repo = await installedRepo(id)
  await rm(markerPath(id), { force: true })
  for (const r of new Set([repo, s.repo])) await rm(join(modelsDir(), ...r.split('/')), { recursive: true, force: true })
}
