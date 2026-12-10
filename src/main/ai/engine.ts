/**
 * Local inference engines on top of transformers.js + onnxruntime-node (CPU,
 * runs natively on Apple Silicon). Loaded lazily inside the AI worker process
 * only, so the main process never pays for it.
 *
 * Offline rule: `allowRemoteModels` is false for every job. Only
 * `downloadModel` (an explicit user action) turns it on.
 */
import type { AiModelId, CaptionSegment } from '../../shared/ai'
import { join } from 'node:path'
import { installedRepo, modelDir, modelSpec, modelsDir, sha256File } from './models'
import { rm } from 'node:fs/promises'
import { objectAlpha, objectInput } from './objectMatte'
import { downloadModelFile, type FetchLike } from './fileDownload'
import { extractTarBz2, extractTarGz } from './tarGz'
import { SherpaWhisper } from './sherpaWhisper'
import type { DfnRunner } from '../../core/audio/deepFilter'
import { SPLEETER_BINS, SPLEETER_FRAMES, type StemRunner } from '../../core/audio/spleeter'
import { loadDeepFilterRunner } from './deepFilterEngine'
import { kokoroFiles, loadKokoro, type KokoroEngine } from './kokoro'
import { readFile } from 'node:fs/promises'
import { readTorchCheckpoint } from './torchWeights'
import { compactNetOnnx, type TileRunner } from './upscaler'
import { LAMA_SIZE, type InpaintRunner } from './inpaint'
import { DEPTH_SIZE, depthInput, depthMap } from './parallax'

/** Electron's net.fetch in the utility process (follows the system proxy), else Node's fetch. */
async function netFetch(): Promise<FetchLike | undefined> {
  if (!process.versions.electron) return undefined
  try {
    const { net } = await import('electron')
    return net?.fetch ? (net.fetch.bind(net) as unknown as FetchLike) : undefined
  } catch {
    return undefined
  }
}

/** Download a model whose files are plain HTTPS assets (checked against their SHA-256). */
export async function downloadFileModel(id: AiModelId, onProgress: (fraction: number, detail: string) => void, signal?: AbortSignal, fetchImpl?: FetchLike): Promise<void> {
  const spec = modelSpec(id)
  if (!spec.files) throw new Error('Not a direct-download model')
  const total = spec.files.reduce((a, f) => a + f.bytes, 0)
  // .tar.bz2 archives take a while to unpack: the last quarter of the bar.
  const unpackShare = spec.files.some((f) => f.name.endsWith('.tar.bz2')) ? 0.25 : 0
  const dlShare = 1 - unpackShare
  let before = 0
  for (const f of spec.files) {
    const dest = join(modelDir(id), f.name)
    const membersOk = f.members ? await membersIntact(modelDir(id), f.members) : false
    if (!membersOk) {
      await downloadModelFile(f, dest, {
        fetchImpl: fetchImpl ?? (await netFetch()),
        signal,
        onProgress: (loaded) => onProgress(Math.min(0.99, (dlShare * (before + loaded)) / total), `Downloading ${f.name} (${Math.round((before + loaded) / 1048576)} of ${Math.round(total / 1048576)} MB)`)
      })
      if (f.extract && f.name.endsWith('.tar.bz2')) {
        const at = (dlShare * (before + f.bytes)) / total
        await extractTarBz2(dest, modelDir(id), f.extract, (x) => onProgress(Math.min(0.99, at + unpackShare * x * (f.bytes / total)), `Unpacking ${f.name}`), signal)
      } else if (f.extract) await extractTarGz(dest, modelDir(id), f.extract)
      if (f.members) {
        if (!(await membersIntact(modelDir(id), f.members))) throw new Error(`${f.name} unpacked into damaged files. Try the download again.`)
        await rm(dest, { force: true }) // the unpacked files are checked against their published checksums from now on
      }
    }
    before += f.bytes
  }
}

/** Every listed file present with its published SHA-256. */
async function membersIntact(dir: string, members: Record<string, string>): Promise<boolean> {
  for (const [name, sum] of Object.entries(members)) if ((await sha256File(join(dir, name)).catch(() => null)) !== sum) return false
  return true
}
import { quietestCut } from './pcmCuts'

/** The installed sherpa-onnx Whisper files of a speech model. */
export function sherpaWhisperFiles(id: AiModelId): { encoder: string; decoder: string; tokens: string } {
  const spec = modelSpec(id)
  const names = spec.files?.[0]?.extract ?? []
  const pick = (re: RegExp) => {
    const n = names.find((x) => re.test(x))
    if (!n) throw new Error(`${spec.label} has no ${re.source} file`)
    return join(modelDir(id), n)
  }
  return { encoder: pick(/encoder(\.int8)?\.onnx$/), decoder: pick(/decoder(\.int8)?\.onnx$/), tokens: pick(/tokens\.txt$/) }
}

export interface SpeechEngine {
  /**
   * 16 kHz mono PCM in, segments with times (seconds) relative to the PCM
   * start. With `words`, segments also carry word timestamps when the model
   * can give them (otherwise they are left out and estimated later).
   */
  transcribe(pcm: Float32Array, opts: { language?: string; translate?: boolean; words?: boolean; /** Keep hesitations ("um", "uh") in the text (AI-006). */ verbatim?: boolean }): Promise<{ segments: CaptionSegment[]; language?: string }>
}

type WordChunk = { text: string; timestamp: [number | null, number | null] }

/** Whisper sees at most 30 s at once; word windows stay under it and are cut in pauses. */
const WORD_WINDOW_MAX = 28
const WORD_WINDOW_MIN = 18

/**
 * Word timestamps over ≤28 s windows cut in pauses. transformers.js's own
 * long-audio chunking (chunk_length_s) is known to produce broken word times
 * (huggingface/transformers.js#1358), so each window is a single Whisper pass.
 * A window whose word times look broken (most words zero-length) keeps only
 * its text, and the app estimates its word timing instead.
 */
export async function transcribeWordWindows(pcm: Float32Array, run: (window: Float32Array) => Promise<{ text?: string; chunks?: WordChunk[] }>, rate = 16000): Promise<CaptionSegment[]> {
  const out: CaptionSegment[] = []
  let pos = 0
  while (pcm.length - pos >= rate * 0.1) {
    const rest = pcm.length - pos
    const len = rest <= rate * (WORD_WINDOW_MAX + 1) ? rest : Math.max(rate, quietestCut(pcm, pos + rate * WORD_WINDOW_MIN, pos + rate * WORD_WINDOW_MAX, rate) - pos)
    const winLen = len / rate
    const off = pos / rate
    const r = await run(pcm.subarray(pos, pos + len))
    const words = (r.chunks ?? [])
      .filter((c) => c.text.trim())
      .map((c) => {
        const s = Math.max(0, Math.min(winLen, c.timestamp[0] ?? 0))
        const e = Math.max(s, Math.min(winLen, c.timestamp[1] ?? winLen))
        return { text: c.text.trim(), start: off + s, end: off + e }
      })
    if (words.length) {
      const text = (r.text ?? '').trim() || words.map((w) => w.text).join(' ')
      const broken = words.filter((w) => w.end - w.start < 0.005).length > words.length / 2
      out.push({ text, start: words[0].start, end: Math.max(words[words.length - 1].end, words[0].start), ...(broken ? {} : { words }) })
    }
    pos += len
  }
  return out
}

export interface MattingEngine {
  /** RGBA frame in, one alpha byte per pixel out (255 = foreground person). */
  matte(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array>
}

export interface Engines {
  speech(id: AiModelId): Promise<SpeechEngine>
  matting(): Promise<MattingEngine>
  /** General-object matting with an installed 'object' model (ISNet / U²-Net). */
  objectMatting(id: AiModelId): Promise<MattingEngine>
  download(id: AiModelId, onProgress: (fraction: number, detail: string) => void): Promise<void>
  /** DeepFilterNet 3 networks (speech enhancement). */
  enhancer(): Promise<DfnRunner>
  /** An installed translation model (Opus-MT). */
  translator(id: AiModelId): Promise<TranslationEngine>
  /** Kokoro neural text to speech. */
  kokoro(): Promise<KokoroEngine>
  /** Spleeter 2-stems networks (vocal isolation / removal, AU-020). */
  separator(): Promise<StemRunner>
  /** Real-ESRGAN upscaler (PH-013 / VE-031 / AI-023): network scale factor + tile runner. */
  upscaler?(id: AiModelId): Promise<{ scale: number; run: TileRunner }>
  /** LaMa inpainting network at LAMA_SIZE² (PH-011 / AI-030). */
  inpainter?(id: AiModelId): Promise<InpaintRunner>
  /** Depth Anything V2 Small (PH-024): RGBA in, depth 0 (far) … 1 (near) per pixel out. */
  depth?(id: AiModelId): Promise<(rgba: Uint8Array, width: number, height: number) => Promise<Float32Array>>
}

export interface TranslationEngine {
  /** One translation per text, same order. */
  translate(texts: string[]): Promise<string[]>
}

type Tf = typeof import('@huggingface/transformers')

async function loadTf(allowRemote: boolean): Promise<Tf> {
  const tf = await import('@huggingface/transformers')
  tf.env.cacheDir = modelsDir()
  tf.env.localModelPath = modelsDir()
  tf.env.allowLocalModels = true
  tf.env.allowRemoteModels = allowRemote
  return tf
}

export function transformersEngines(): Engines {
  return {
    async speech(id) {
      const spec = modelSpec(id)
      if (spec.purpose !== 'speech') throw new Error('Not a speech model')
      // An install from before the GitHub-hosted models used a transformers.js export; load what is on disk.
      const repo = await installedRepo(id)
      if (spec.files && repo === spec.repo) return SherpaWhisper.load(sherpaWhisperFiles(id))
      const tf = await loadTf(false)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const asr: any = await tf.pipeline('automatic-speech-recognition', repo, { dtype: spec.dtype as never, device: 'cpu' })
      // Word timestamps need the cross-attention outputs only the "_timestamped" exports have.
      let wordCapable = repo.endsWith('_timestamped')
      return {
        async transcribe(pcm, opts) {
          const task = opts.translate ? 'translate' : 'transcribe'
          if (opts.words && wordCapable) {
            try {
              const segments = await transcribeWordWindows(pcm, async (win) => {
                const r = await asr(win, { return_timestamps: 'word', ...(opts.language ? { language: opts.language } : {}), task })
                return Array.isArray(r) ? r[0] : r
              })
              return { segments, language: opts.language }
            } catch (err) {
              // Fall back to sentence timestamps (word timing gets estimated in the app).
              wordCapable = false
              console.warn('[ai] word timestamps failed, using segment timestamps:', err instanceof Error ? err.message : err)
            }
          }
          const out = await asr(pcm, {
            chunk_length_s: 30,
            stride_length_s: 5,
            return_timestamps: true,
            ...(opts.language ? { language: opts.language } : {}),
            task
          })
          const chunks: { text: string; timestamp: [number, number | null] }[] = Array.isArray(out) ? out[0]?.chunks ?? [] : out.chunks ?? []
          return { segments: chunks.map((c) => ({ text: c.text, start: c.timestamp[0] ?? 0, end: c.timestamp[1] ?? null })), language: opts.language }
        }
      }
    },
    async matting() {
      const spec = modelSpec('modnet')
      const tf = await loadTf(false)
      const model = await tf.AutoModel.from_pretrained(spec.repo, { dtype: spec.dtype as never, device: 'cpu' })
      const processor = await tf.AutoProcessor.from_pretrained(spec.repo)
      return {
        async matte(rgba, width, height) {
          const img = new tf.RawImage(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength), width, height, 4).rgb()
          const { pixel_values } = await processor(img)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { output } = (await model({ input: pixel_values })) as any
          const mask = await tf.RawImage.fromTensor(output[0].mul(255).to('uint8')).resize(width, height)
          return new Uint8Array(mask.data.buffer, mask.data.byteOffset, width * height)
        }
      }
    },
    async objectMatting(id) {
      const spec = modelSpec(id)
      if (spec.purpose !== 'object' || !spec.files || !spec.input) throw new Error('Not an object cutout model')
      const input = spec.input
      // onnxruntime-node directly: these are plain ONNX graphs, not transformers.js repositories.
      const ort = await import('onnxruntime-node')
      const session = await ort.InferenceSession.create(join(modelDir(id), spec.files[0].name), { executionProviders: ['cpu'] })
      return {
        async matte(rgba, width, height) {
          const S = input.size
          const tensor = new ort.Tensor('float32', objectInput(rgba, width, height, input), [1, 3, S, S])
          const out = await session.run({ [session.inputNames[0]]: tensor })
          return objectAlpha(out[session.outputNames[0]].data as Float32Array, S, width, height)
        }
      }
    },
    async enhancer() {
      return loadDeepFilterRunner(modelDir('deepfilternet3'))
    },
    async upscaler(id) {
      const spec = modelSpec(id)
      if (spec.purpose !== 'upscale' || !spec.files) throw new Error('Not an upscaler model')
      // The official PyTorch weights → ONNX graph built in memory (no converted third-party file).
      const net = compactNetOnnx(readTorchCheckpoint(new Uint8Array(await readFile(join(modelDir(id), spec.files[0].name)))))
      const ort = await import('onnxruntime-node')
      const session = await ort.InferenceSession.create(net.onnx, { executionProviders: ['cpu'], logSeverityLevel: 3 })
      return {
        scale: net.scale,
        async run(chw, w, h) {
          const out = await session.run({ input: new ort.Tensor('float32', chw, [1, 3, h, w]) })
          return out.output.data as Float32Array
        }
      }
    },
    async depth(id) {
      const spec = modelSpec(id)
      if (spec.purpose !== 'depth' || !spec.files) throw new Error('Not a depth model')
      const ort = await import('onnxruntime-node')
      const session = await ort.InferenceSession.create(join(modelDir(id), spec.files[0].name), { executionProviders: ['cpu'], logSeverityLevel: 3 })
      const S = DEPTH_SIZE
      return async (rgba, w, h) => {
        const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', depthInput(rgba, w, h), [1, 3, S, S]) })
        return depthMap(out[session.outputNames[0]].data as Float32Array, S, w, h)
      }
    },
    async inpainter(id) {
      const spec = modelSpec(id)
      if (spec.purpose !== 'inpaint' || !spec.files) throw new Error('Not an inpainting model')
      const ort = await import('onnxruntime-node')
      const session = await ort.InferenceSession.create(join(modelDir(id), spec.files[0].name), { executionProviders: ['cpu'], logSeverityLevel: 3 })
      const S = LAMA_SIZE
      return async (image, mask) => {
        const out = await session.run({ image: new ort.Tensor('float32', image, [1, 3, S, S]), mask: new ort.Tensor('float32', mask, [1, 1, S, S]) })
        return out[session.outputNames[0]].data as Float32Array
      }
    },
    async kokoro() {
      return loadKokoro(kokoroFiles(modelDir('kokoro-82m')))
    },
    async separator() {
      return loadSpleeter(modelDir('spleeter-2stems'))
    },
    async translator(id) {
      const spec = modelSpec(id)
      if (spec.purpose !== 'translate') throw new Error('Not a translation model')
      const tf = await loadTf(false)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mt: any = await tf.pipeline('translation', spec.repo, { dtype: spec.dtype as never, device: 'cpu' })
      return {
        async translate(texts) {
          const out = (await mt(texts, { max_new_tokens: 256 })) as { translation_text: string }[] | { translation_text: string }
          const list = Array.isArray(out) ? out : [out]
          return texts.map((_, i) => (list[i]?.translation_text ?? '').trim())
        }
      }
    },
    async download(id, onProgress) {
      const spec = modelSpec(id)
      if (spec.files) return downloadFileModel(id, onProgress)
      const tf = await loadTf(true)
      const files = new Map<string, { loaded: number; total: number }>()
      const progress_callback = (e: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (e.status !== 'progress' || !e.file) return
        files.set(e.file, { loaded: e.loaded ?? 0, total: e.total ?? 0 })
        let loaded = 0
        let total = 0
        for (const f of files.values()) {
          loaded += f.loaded
          total += f.total
        }
        // Total grows as new files start; scale by the expected size so the bar doesn't jump back.
        const expected = Math.max(total, spec.sizeMb * 1024 * 1024)
        onProgress(Math.min(0.99, loaded / expected), `Downloading ${e.file.split('/').pop()}`)
      }
      if (spec.purpose === 'speech' || spec.purpose === 'translate') {
        const task = spec.purpose === 'speech' ? 'automatic-speech-recognition' : 'translation'
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const p: any = await tf.pipeline(task, spec.repo, { dtype: spec.dtype as never, device: 'cpu', progress_callback })
        await p.dispose?.()
      } else {
        const m = await tf.AutoModel.from_pretrained(spec.repo, { dtype: spec.dtype as never, device: 'cpu', progress_callback })
        await tf.AutoProcessor.from_pretrained(spec.repo, { progress_callback })
        await m.dispose?.()
      }
    }
  }
}

/** The two Spleeter networks as one runner (both see the same magnitudes). */
export async function loadSpleeter(dir: string): Promise<StemRunner> {
  const ort = await import('onnxruntime-node')
  const opts = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' as const }
  const [voc, acc] = await Promise.all([ort.InferenceSession.create(join(dir, 'vocals.onnx'), opts), ort.InferenceSession.create(join(dir, 'accompaniment.onnx'), opts)])
  return async (mag, splits) => {
    const dims = [2, splits, SPLEETER_FRAMES, SPLEETER_BINS]
    const one = async (s: typeof voc) => {
      const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', mag, dims) })
      return r[s.outputNames[0]].data as Float32Array
    }
    // One network at a time keeps peak memory down.
    const vocals = await one(voc)
    const accompaniment = await one(acc)
    return { vocals, accompaniment }
  }
}
