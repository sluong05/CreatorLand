/**
 * Catalog and on-disk state of the OPTIONAL AI models.
 *
 * Models are never bundled and never fetched implicitly: the user starts a
 * download from the AI panel (each entry shows size and license), and only the
 * download job is allowed to use the network. Files are stored by
 * transformers.js under `<modelsDir>/<repo>/...`; a marker file records a
 * completed download so a half-finished one never counts as installed.
 */
import { createReadStream, mkdirSync } from 'node:fs'
import { readdir, rm, stat, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative, sep } from 'node:path'
import type { AiModelId, AiModelInfo, AiModelPurpose, ModelVerifyResult } from '../../shared/ai'
import { stateDir } from '../services/appPaths'
import { LANGUAGE_NAMES, TRANSLATION_PAIRS } from '../../core/ai/translate'
import { KOKORO_FILE_NAMES } from './kokoroFiles'

/** A model file downloaded directly (not through transformers.js), checked against its SHA-256. */
export interface ModelFile {
  name: string
  url: string
  sha256: string
  bytes: number
  /** A .tar.gz / .tar.bz2 whose listed members are unpacked next to it (flattened) after the checksum passed. */
  extract?: string[]
  /**
   * Published SHA-256 of each extracted member. When given, the members are
   * checked after unpacking and the archive itself is deleted (Verify then
   * checks the members against these pinned values).
   */
  members?: Record<string, string>
}

export interface ModelSpec {
  id: AiModelId
  purpose: AiModelPurpose
  label: string
  description: string
  sizeMb: number
  license: string
  repo: string
  /** transformers.js dtype per ONNX file (keeps downloads small without hurting quality much). */
  dtype: Record<string, string> | string
  /** Direct downloads (raw ONNX files); absent = a transformers.js repository from huggingface.co. */
  files?: ModelFile[]
  /** General-object matting models: square input size and per-channel normalization (rembg's settings). */
  input?: { size: number; mean: [number, number, number]; std: [number, number, number] }
}

/**
 * Speech models come from the sherpa-onnx GitHub releases (Whisper ONNX export,
 * run by sherpaWhisper.ts). Installs of the earlier huggingface.co
 * transformers.js exports (marker repo `onnx-community/whisper-*`) keep working
 * from their own files and show as "outdated".
 */
export const SHERPA_WHISPER_REPO = 'k2-fsa/sherpa-onnx'

export const MODEL_SPECS: readonly ModelSpec[] = [
  {
    id: 'whisper-tiny',
    purpose: 'speech',
    label: 'Speech: Whisper Tiny',
    description: 'Fastest captions with word timing, ~100 languages. Good for clear speech; makes more mistakes than Base.',
    sizeMb: 111,
    license: 'MIT (OpenAI Whisper weights); Apache-2.0 (sherpa-onnx ONNX export)',
    repo: SHERPA_WHISPER_REPO,
    dtype: 'fp32',
    files: [
      {
        name: 'sherpa-onnx-whisper-tiny.tar.bz2',
        url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.tar.bz2',
        sha256: 'c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1',
        bytes: 116204861,
        extract: ['tiny-encoder.onnx', 'tiny-decoder.int8.onnx', 'tiny-tokens.txt'],
        members: {
          'tiny-encoder.onnx': '42c1d4cbf889632ba21ab6f0d4064c80209755f265ce5cd630db4a6793e7089c',
          'tiny-decoder.int8.onnx': 'd2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925',
          'tiny-tokens.txt': 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126'
        }
      }
    ]
  },
  {
    id: 'whisper-base',
    purpose: 'speech',
    label: 'Speech: Whisper Base (recommended)',
    description: 'Balanced speed and accuracy for auto captions with word timing, ~100 languages.',
    sizeMb: 199,
    license: 'MIT (OpenAI Whisper weights); Apache-2.0 (sherpa-onnx ONNX export)',
    repo: SHERPA_WHISPER_REPO,
    dtype: 'fp32',
    files: [
      {
        name: 'sherpa-onnx-whisper-base.tar.bz2',
        url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.tar.bz2',
        sha256: '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de',
        bytes: 207557382,
        extract: ['base-encoder.onnx', 'base-decoder.int8.onnx', 'base-tokens.txt'],
        members: {
          'base-encoder.onnx': '5a6b87cb313993f6c9fefec9e7027556f6cb30becddf49655bee36c50ecc12d7',
          'base-decoder.int8.onnx': '9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d',
          'base-tokens.txt': 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126'
        }
      }
    ]
  },
  {
    id: 'whisper-small',
    purpose: 'speech',
    label: 'Speech: Whisper Small',
    description: 'Most accurate captions here, about 3x slower than Base.',
    sizeMb: 610,
    license: 'MIT (OpenAI Whisper weights); Apache-2.0 (sherpa-onnx ONNX export)',
    repo: SHERPA_WHISPER_REPO,
    dtype: 'fp32',
    files: [
      {
        name: 'sherpa-onnx-whisper-small.tar.bz2',
        url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-small.tar.bz2',
        sha256: '486a46afbb7ba798507190ffe02fea2dd726049af212e774537efac6afb210a6',
        bytes: 639387718,
        extract: ['small-encoder.onnx', 'small-decoder.int8.onnx', 'small-tokens.txt'],
        members: {
          'small-encoder.onnx': '119bd1e8ba0524baee1687f6b22bf0abd2fe539549cd000734edbca81c66751e',
          'small-decoder.int8.onnx': 'acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee',
          'small-tokens.txt': 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126'
        }
      }
    ]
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
  },
  {
    id: 'isnet-general',
    purpose: 'object',
    label: 'Object cutout: ISNet general (recommended)',
    description: 'Removes the background behind any main subject: products, animals, objects and people. Best edges; about 1 s per frame on Apple Silicon.',
    sizeMb: 171,
    license: 'Apache-2.0 (DIS / ISNet)',
    repo: 'xuebinqin/DIS',
    dtype: 'fp32',
    files: [
      {
        name: 'isnet-general-use.onnx',
        url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx',
        sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a',
        bytes: 178648008
      }
    ],
    input: { size: 1024, mean: [0.5, 0.5, 0.5], std: [1, 1, 1] }
  },
  {
    id: 'u2netp',
    purpose: 'object',
    label: 'Object cutout: U²-Net small (fast)',
    description: 'Small, fast general-object cutout. Softer edges than ISNet; good for quick previews and long videos.',
    sizeMb: 4.4,
    license: 'Apache-2.0 (U²-Net)',
    repo: 'xuebinqin/U-2-Net',
    dtype: 'fp32',
    files: [
      {
        name: 'u2netp.onnx',
        url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx',
        sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
        bytes: 4574861
      }
    ],
    input: { size: 320, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] }
  },
  {
    id: 'deepfilternet3',
    purpose: 'enhance',
    label: 'Voice: DeepFilterNet 3 noise removal',
    description: 'Neural speech enhancement for "Reduce noise" (AI mode): removes background noise from voices far better than the standard filter. Faster than real time on the CPU.',
    sizeMb: 8,
    license: 'MIT / Apache-2.0 (DeepFilterNet)',
    repo: 'Rikorose/DeepFilterNet',
    dtype: 'fp32',
    files: [
      {
        name: 'DeepFilterNet3_onnx.tar.gz',
        // Pinned to a commit so the checksum stays valid.
        url: 'https://raw.githubusercontent.com/Rikorose/DeepFilterNet/7b14b895fe7fc42cab72b4a4c1e49c982bd6404b/models/DeepFilterNet3_onnx.tar.gz',
        sha256: 'c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616',
        bytes: 7983136,
        extract: ['enc.onnx', 'erb_dec.onnx', 'df_dec.onnx', 'config.ini']
      }
    ]
  },
  {
    id: 'kokoro-82m',
    purpose: 'tts',
    label: 'Voice: Kokoro natural text to speech (English)',
    description: '19 natural-sounding US English voices for text to speech, generated on this computer. Pronunciation comes from a 180,000-word dictionary; unusual names may be read in pieces.',
    sizeMb: 118,
    license: 'Apache-2.0 (Kokoro-82M, misaki lexicon); MIT (ONNX export)',
    repo: 'hexgrad/Kokoro-82M',
    dtype: 'q8',
    files: [
      {
        name: KOKORO_FILE_NAMES.model,
        url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx',
        sha256: '6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb',
        bytes: 92361271
      },
      {
        name: KOKORO_FILE_NAMES.voices,
        url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin',
        sha256: 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
        bytes: 28214398
      },
      {
        name: KOKORO_FILE_NAMES.lexicons[0],
        url: 'https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data/us_gold.json',
        sha256: 'dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f',
        bytes: 3000469
      },
      {
        name: KOKORO_FILE_NAMES.lexicons[1],
        url: 'https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data/us_silver.json',
        sha256: 'de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475',
        bytes: 3099517
      }
    ]
  },
  {
    id: 'spleeter-2stems',
    purpose: 'separate',
    label: 'Voice: Spleeter vocal isolation',
    description: 'Splits a mix into voice and music for "Isolate voice" and "Remove vocals" in a clip\'s audio settings. About 2x faster than real time on the CPU.',
    sizeMb: 71,
    license: 'MIT (Deezer Spleeter 2-stems weights); Apache-2.0 (sherpa-onnx ONNX export)',
    repo: 'deezer/spleeter',
    dtype: 'fp32',
    files: [
      {
        name: 'sherpa-onnx-spleeter-2stems.tar.bz2',
        url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/sherpa-onnx-spleeter-2stems.tar.bz2',
        sha256: 'e26401d9c1801f43c0229731d78d32c2e80085e3aceedeb25f29d2de5fa68ca2',
        bytes: 74682545,
        extract: ['vocals.onnx', 'accompaniment.onnx'],
        members: {
          'vocals.onnx': 'bdc16ab6bf6117ddd4842c19e80e40e2be188fc555295064d424616b0224ac97',
          'accompaniment.onnx': '671ace17acd3720674a2bc14de32ac6292453dec20d9eb0ba4255d4ad8e3d8c0'
        }
      }
    ]
  },
  {
    id: 'realesr-general-x4v3',
    purpose: 'upscale',
    label: 'Enhance: Real-ESRGAN upscaler',
    description: 'Upscales photos and videos 2× or 4× with sharper, cleaner detail than plain resizing ("Enhance quality"). Slow on video: roughly a second or more per frame.',
    sizeMb: 4.9,
    license: 'BSD-3-Clause (Real-ESRGAN, xinntao)',
    repo: 'xinntao/Real-ESRGAN',
    dtype: 'fp32',
    files: [
      {
        // The official PyTorch weights; the app builds the ONNX graph itself (main/ai/upscaler.ts).
        name: 'realesr-general-x4v3.pth',
        url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth',
        sha256: '8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292',
        bytes: 4885111
      }
    ]
  },
  {
    id: 'lama-inpaint',
    purpose: 'inpaint',
    label: 'Remove object: LaMa inpainting',
    description: 'Paint over an unwanted object, logo or person and it is filled in from its surroundings. Works on photos and on a fixed area of a video.',
    sizeMb: 88,
    license: 'Apache-2.0 (LaMa, Samsung AI; ONNX export from OpenCV Zoo)',
    repo: 'advimman/lama',
    dtype: 'fp32',
    files: [
      {
        name: 'inpainting_lama_2025jan.onnx',
        // OpenCV Zoo (Apache-2.0), pinned to a commit so the checksum stays valid.
        url: 'https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/inpainting_lama/inpainting_lama_2025jan.onnx',
        sha256: '7df918ac3921d3daf0aae1d219776cf0dc4e4935f035af81841b40adcf74fdf2',
        bytes: 92591623
      }
    ]
  },
  {
    id: 'depth-anything-v2-small',
    purpose: 'depth',
    label: '3D photo: Depth Anything V2 Small',
    description: 'Estimates depth in a photo so "3D photo" can turn it into a short video where the foreground and background move differently.',
    sizeMb: 95,
    license: 'Apache-2.0 (Depth Anything V2 Small; ONNX export by fabio-sim, Apache-2.0)',
    repo: 'DepthAnything/Depth-Anything-V2',
    dtype: 'fp32',
    files: [
      {
        name: 'depth_anything_v2_vits.onnx',
        url: 'https://github.com/fabio-sim/Depth-Anything-ONNX/releases/download/v2.0.0/depth_anything_v2_vits.onnx',
        sha256: 'd2b11a11c1d4a12b47608fa65a17ee9a4c605b55ee1730c8e3b526304f2562be',
        bytes: 99373606
      }
    ]
  },
  ...TRANSLATION_PAIRS.map(
    (pair): ModelSpec => ({
      id: `opus-mt-${pair.from}-${pair.to}` as AiModelId,
      purpose: 'translate',
      label: `Translate: ${LANGUAGE_NAMES[pair.from]} → ${LANGUAGE_NAMES[pair.to]}`,
      description: `Translates captions from ${LANGUAGE_NAMES[pair.from]} to ${LANGUAGE_NAMES[pair.to]} for bilingual or translated subtitles (Opus-MT, Helsinki-NLP).`,
      sizeMb: 80,
      license: 'CC-BY-4.0 (Opus-MT, Helsinki-NLP)',
      repo: `Xenova/opus-mt-${pair.from}-${pair.to}`,
      dtype: 'q8'
    })
  )
]

/** Folder holding a model's files: `<models>/<repo>` (transformers.js layout) or `<models>/files/<id>`. */
export function modelDir(id: AiModelId, repo?: string): string {
  const s = modelSpec(id)
  // An install from an earlier transformers.js repository keeps its own layout.
  if (s.files && repo && repo !== s.repo) return join(modelsDir(), ...repo.split('/'))
  if (s.files) return join(modelsDir(), 'files', s.id)
  return join(modelsDir(), ...(repo ?? s.repo).split('/'))
}

/** Where the download comes from (shown before downloading). */
export function modelSource(s: ModelSpec): string {
  return s.files ? new URL(s.files[0].url).host : 'huggingface.co'
}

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
    const dir = modelDir(s.id, repo)
    out.push({
      id: s.id,
      purpose: s.purpose,
      label: s.label,
      description: s.description,
      sizeMb: s.sizeMb,
      license: s.license,
      repo: s.repo,
      source: modelSource(s),
      path: dir,
      installed,
      ...(installed && repo !== s.repo ? { outdated: true } : {}),
      ...(installed ? { bytesOnDisk: await dirSize(dir) } : {})
    })
  }
  return out
}

/** SHA-256 (hex) of a file, streamed. */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await listFiles(p)))
    else if (e.isFile()) out.push(p)
  }
  return out
}

/**
 * Record a finished download. The marker lists every file with its SHA-256
 * so a later Verify can tell whether a file was damaged or removed.
 */
export async function markInstalled(id: AiModelId): Promise<void> {
  mkdirSync(join(modelsDir(), '.installed'), { recursive: true })
  const s = modelSpec(id)
  const dir = modelDir(id)
  const files: Record<string, string> = {}
  for (const f of await listFiles(dir)) files[relative(dir, f).split(sep).join('/')] = await sha256File(f)
  await writeFile(markerPath(id), JSON.stringify({ id, repo: s.repo, installedAt: new Date().toISOString(), files }))
}

/**
 * Check an installed model: every recorded file present with the same SHA-256
 * (and, for direct downloads, the published checksum).
 */
export async function verifyModel(id: AiModelId): Promise<ModelVerifyResult> {
  const s = modelSpec(id)
  if (!(await isInstalled(id))) throw new Error(`${s.label} is not installed`)
  const info = (await installedInfo(id)) as { files?: Record<string, string>; repo?: string } | null
  const dir = modelDir(id, typeof info?.repo === 'string' && info.repo ? info.repo : undefined)
  const expected: Record<string, string> = { ...(info?.files ?? {}) }
  const current = !info?.repo || info.repo === s.repo
  if (current)
    for (const f of s.files ?? []) {
      if (f.members) Object.assign(expected, f.members) // archive deleted after unpacking: check its pinned members
      else expected[f.name] = f.sha256
    }
  const problems: string[] = []
  const names = Object.keys(expected)
  if (!names.length) problems.push('No checksums were recorded for this download (installed by an older version). Download it again to verify it later.')
  for (const name of names) {
    const path = join(dir, ...name.split('/'))
    const actual = await sha256File(path).catch(() => null)
    if (actual === null) problems.push(`${name} is missing`)
    else if (actual !== expected[name]) problems.push(`${name} is damaged (checksum differs)`)
  }
  return { intact: problems.length === 0, files: names.length, problems }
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
  if (s.files) {
    await rm(modelDir(id), { recursive: true, force: true })
    if (repo !== s.repo) await rm(join(modelsDir(), ...repo.split('/')), { recursive: true, force: true })
  } else for (const r of new Set([repo, s.repo])) await rm(join(modelsDir(), ...r.split('/')), { recursive: true, force: true })
}
