/**
 * Local inference engines on top of transformers.js + onnxruntime-node (CPU,
 * runs natively on Apple Silicon). Loaded lazily inside the AI worker process
 * only, so the main process never pays for it.
 *
 * Offline rule: `allowRemoteModels` is false for every job. Only
 * `downloadModel` (an explicit user action) turns it on.
 */
import type { AiModelId, CaptionSegment } from '../../shared/ai'
import { modelSpec, modelsDir } from './models'

export interface SpeechEngine {
  /** 16 kHz mono PCM in, segments with times (seconds) relative to the PCM start. */
  transcribe(pcm: Float32Array, opts: { language?: string; translate?: boolean }): Promise<{ segments: CaptionSegment[]; language?: string }>
}

export interface MattingEngine {
  /** RGBA frame in, one alpha byte per pixel out (255 = foreground person). */
  matte(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array>
}

export interface Engines {
  speech(id: AiModelId): Promise<SpeechEngine>
  matting(): Promise<MattingEngine>
  download(id: AiModelId, onProgress: (fraction: number, detail: string) => void): Promise<void>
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
      const tf = await loadTf(false)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const asr: any = await tf.pipeline('automatic-speech-recognition', spec.repo, { dtype: spec.dtype as never, device: 'cpu' })
      return {
        async transcribe(pcm, opts) {
          const out = await asr(pcm, {
            chunk_length_s: 30,
            stride_length_s: 5,
            return_timestamps: true,
            ...(opts.language ? { language: opts.language } : {}),
            task: opts.translate ? 'translate' : 'transcribe'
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
    async download(id, onProgress) {
      const spec = modelSpec(id)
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
      if (spec.purpose === 'speech') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const p: any = await tf.pipeline('automatic-speech-recognition', spec.repo, { dtype: spec.dtype as never, device: 'cpu', progress_callback })
        await p.dispose?.()
      } else {
        const m = await tf.AutoModel.from_pretrained(spec.repo, { dtype: spec.dtype as never, device: 'cpu', progress_callback })
        await tf.AutoProcessor.from_pretrained(spec.repo, { progress_callback })
        await m.dispose?.()
      }
    }
  }
}
