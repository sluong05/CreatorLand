/**
 * Whisper speech recognition on the sherpa-onnx ONNX export (GitHub-hosted,
 * MIT weights) run directly with onnxruntime-node: no Python, no sherpa
 * runtime, no huggingface.co.
 *
 *  - features: whisperMel.ts (Whisper's log-mel, 80 bins)
 *  - encoder → cross-attention keys/values; greedy decoding with the
 *    decoder's self-attention cache (sherpa layout: tokens, caches, offset)
 *  - word timestamps: the published decoder doesn't output its attention, so
 *    the model is patched in memory (onnxProto.ts) to also output the
 *    cross-attention Softmax of the upper half of its layers; whisperAlign.ts
 *    turns that into word times with DTW, as openai/whisper does.
 *  - optional verbatim prompt (keeps "um"/"uh", which Whisper otherwise drops).
 *
 * Audio is processed in ≤ 28 s windows cut in pauses (Whisper sees 30 s).
 */
import { readFile } from 'node:fs/promises'
import type { CaptionSegment } from '../../shared/ai'
import type { SpeechEngine } from './engine'
import { onnxMetadata, onnxNodeOutputs, withExtraOutputs } from './onnxProto'
import { quietestCut } from './pcmCuts'
import { alignmentMatrix, refineWithEnergy, tidyWordTimes, tokenBoundaries, wordsFromTokens, type TimedWord } from './whisperAlign'
import { WHISPER_RATE, whisperLogMel } from './whisperMel'
import { WhisperTokenizer } from './whisperTokenizer'

type Ort = typeof import('onnxruntime-node')
type Session = import('onnxruntime-node').InferenceSession
type Tensor = import('onnxruntime-node').Tensor

export interface SherpaWhisperFiles {
  encoder: string
  decoder: string
  tokens: string
}

/** Prompt that makes Whisper write hesitations verbatim (AI-006). */
export const VERBATIM_PROMPT = 'Umm, let me think like, hmm... Okay, here\'s what I\'m, like, thinking. Uh, so, um, yeah.'

const WINDOW_MAX = 28
const WINDOW_MIN = 18
const MAX_FRAMES = 3000
const TAIL_PAD_FRAMES = 1000

interface Meta {
  nMels: number
  nTextLayer: number
  nTextCtx: number
  sot: number
  eot: number
  translate: number
  transcribe: number
  noTimestamps: number
  noSpeech: number
  sotPrev: number
  sotLm: number
  multilingual: boolean
  langCodes: string[]
  langTokens: number[]
  nonSpeech: number[]
}

function parseMeta(m: Record<string, string>): Meta {
  const num = (k: string, d?: number) => {
    const v = Number(m[k])
    if (Number.isFinite(v)) return v
    if (d !== undefined) return d
    throw new Error(`The speech model is missing "${k}"`)
  }
  const list = (k: string) => (m[k] ? m[k].split(',').filter(Boolean) : [])
  return {
    nMels: num('n_mels', 80),
    nTextLayer: num('n_text_layer'),
    nTextCtx: num('n_text_ctx', 448),
    sot: num('sot'),
    eot: num('eot'),
    translate: num('translate'),
    transcribe: num('transcribe'),
    noTimestamps: num('no_timestamps'),
    noSpeech: num('no_speech'),
    sotPrev: num('sot_prev'),
    sotLm: num('sot_lm'),
    multilingual: m.is_multilingual === '1',
    langCodes: list('all_language_codes'),
    langTokens: list('all_language_tokens').map(Number),
    nonSpeech: list('non_speech_tokens').map(Number)
  }
}

function logSoftmaxAt(row: Float32Array, idx: number): number {
  let max = -Infinity
  for (let i = 0; i < row.length; i++) if (row[i] > max) max = row[i]
  let sum = 0
  for (let i = 0; i < row.length; i++) sum += Math.exp(row[i] - max)
  return row[idx] - max - Math.log(sum)
}

/** Ends of a degenerate loop: the last `k` tokens repeated 3+ times in a row. */
export function repeatingTail(tokens: readonly number[]): number {
  for (let k = 1; k <= 24 && k * 3 <= tokens.length; k++) {
    let reps = 1
    for (let r = 1; (r + 1) * k <= tokens.length; r++) {
      let same = true
      for (let i = 0; i < k; i++) if (tokens[tokens.length - 1 - i] !== tokens[tokens.length - 1 - r * k - i]) same = false
      if (!same) break
      reps++
    }
    // Single-token runs need more repeats ("no no no" is real speech).
    if (reps >= (k === 1 ? 6 : 3)) return k * (reps - 1)
  }
  return 0
}

export interface WindowResult {
  text: string
  words: TimedWord[] | null
  language?: string
  noSpeech: number
  avgLogProb: number
}

export class SherpaWhisper implements SpeechEngine {
  private language: string | undefined
  private constructor(
    private readonly ort: Ort,
    private readonly encoder: Session,
    private readonly decoder: Session,
    private readonly meta: Meta,
    private readonly tok: WhisperTokenizer,
    /** Graph outputs with the cross-attention of the alignment layers (empty = no word times). */
    private readonly attnOutputs: string[]
  ) {}

  static async load(files: SherpaWhisperFiles): Promise<SherpaWhisper> {
    const ort = await import('onnxruntime-node')
    const encBytes = new Uint8Array(await readFile(files.encoder))
    const meta = parseMeta(onnxMetadata(encBytes))
    const tok = new WhisperTokenizer(await readFile(files.tokens, 'utf8'))
    const opts = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' as const }
    const encoder = await ort.InferenceSession.create(encBytes, opts)
    const decBytes = new Uint8Array(await readFile(files.decoder))
    // Softmax nodes alternate self-attention / cross-attention per layer.
    const soft = onnxNodeOutputs(decBytes, 'Softmax')
    let attnOutputs: string[] = []
    let decoder: Session | null = null
    if (soft.length === 2 * meta.nTextLayer) {
      const cross = soft.filter((_, i) => i % 2 === 1)
      attnOutputs = cross.slice(Math.floor(meta.nTextLayer / 2))
      try {
        decoder = await ort.InferenceSession.create(withExtraOutputs(decBytes, attnOutputs), opts)
      } catch (e) {
        console.warn('[ai] word timing unavailable for this speech model:', e instanceof Error ? e.message : e)
        attnOutputs = []
      }
    }
    decoder ??= await ort.InferenceSession.create(decBytes, opts)
    return new SherpaWhisper(ort, encoder, decoder, meta, tok, attnOutputs)
  }

  get wordTiming(): boolean {
    return this.attnOutputs.length > 0
  }

  async transcribe(pcm: Float32Array, opts: { language?: string; translate?: boolean; words?: boolean; verbatim?: boolean }): Promise<{ segments: CaptionSegment[]; language?: string }> {
    const rate = WHISPER_RATE
    const segments: CaptionSegment[] = []
    let pos = 0
    if (opts.language) this.language = opts.language
    while (pcm.length - pos >= rate * 0.1) {
      const rest = pcm.length - pos
      const len = rest <= rate * (WINDOW_MAX + 1) ? rest : Math.max(rate, quietestCut(pcm, pos + rate * WINDOW_MIN, pos + rate * WINDOW_MAX, rate) - pos)
      const off = pos / rate
      const r = await this.window(pcm.subarray(pos, pos + len), { ...opts, words: opts.words || this.wordTiming, language: opts.language ?? this.language })
      this.language ??= r.language
      // Silence / hallucination guard (openai/whisper's no-speech rule).
      const silent = !r.text.trim() || (r.noSpeech > 0.6 && r.avgLogProb < -1)
      let used = len
      if (!silent) {
        // The decoder sometimes ends early (stops after a pause); continue from the last word when speech follows.
        const lastEnd = r.words?.length ? r.words[r.words.length - 1].end : null
        if (lastEnd !== null && len / rate - lastEnd > 1.5 && hasSpeech(pcm.subarray(pos + Math.round((lastEnd + 0.3) * rate), pos + len))) used = Math.max(rate, Math.round((lastEnd + 0.1) * rate))
        segments.push(...toSegments(r, off, used / rate, !!opts.words))
      }
      pos += used
    }
    return { segments, language: this.language }
  }

  /** Transcribe one window (≤ 30 s). */
  async window(pcm: Float32Array, opts: { language?: string; translate?: boolean; words?: boolean; verbatim?: boolean }): Promise<WindowResult> {
    const { ort, meta } = this
    const mel = whisperLogMel(pcm, meta.nMels, 0)
    const frames = Math.min(mel.frames, MAX_FRAMES - 50)
    const total = Math.min(frames + TAIL_PAD_FRAMES, MAX_FRAMES) & ~1
    const input = new Float32Array(meta.nMels * total)
    for (let m = 0; m < meta.nMels; m++) input.set(mel.data.subarray(m * mel.total, m * mel.total + frames), m * total)
    const enc = await this.encoder.run({ mel: new ort.Tensor('float32', input, [1, meta.nMels, total]) })
    const crossK = enc.n_layer_cross_k
    const crossV = enc.n_layer_cross_v
    const encFrames = crossK.dims[2]

    // Language: given, or detected from the first decoder step.
    let language = opts.language && meta.langCodes.includes(opts.language) ? opts.language : undefined
    if (meta.multilingual && !language) {
      const r = await this.step([meta.sot], 0, null, crossK, crossV)
      let best = -Infinity
      meta.langTokens.forEach((t, i) => {
        if (r.last[t] > best) {
          best = r.last[t]
          language = meta.langCodes[i]
        }
      })
    }
    const sotSeq = meta.multilingual ? [meta.sot, meta.langTokens[meta.langCodes.indexOf(language ?? 'en')], opts.translate ? meta.translate : meta.transcribe] : [meta.sot]
    const prompt = opts.verbatim ? [meta.sotPrev, ...this.tok.encode(' ' + VERBATIM_PROMPT.trim()).slice(-(meta.nTextCtx / 2 - 1))] : []
    const initial = [...prompt, ...sotSeq, meta.noTimestamps]
    const sotIndex = prompt.length

    const suppress = new Set<number>([...meta.nonSpeech, meta.sot, meta.sotPrev, meta.sotLm, meta.noSpeech, meta.translate, meta.transcribe, meta.noTimestamps, ...meta.langTokens])
    const first = await this.step(initial, 0, null, crossK, crossV, sotIndex)
    const noSpeech = Math.exp(logSoftmaxAt(first.sotRow!, meta.noSpeech))
    const maxTokens = Math.min(Math.floor(meta.nTextCtx / 2), Math.max(8, Math.ceil((frames / 100) * 6)))
    const out: number[] = []
    let logSum = 0
    let logits = first.last
    let cache = first.cache
    for (let n = 0; n < maxTokens; n++) {
      let best = -1
      let bestV = -Infinity
      for (let i = 0; i < logits.length; i++) {
        if (i > meta.noTimestamps || suppress.has(i)) continue
        if (n === 0 && (i === meta.eot || i === 220)) continue // suppress blank start
        if (logits[i] > bestV) {
          bestV = logits[i]
          best = i
        }
      }
      if (best < 0 || best === meta.eot) break
      logSum += logSoftmaxAt(logits, best)
      out.push(best)
      const cut = repeatingTail(out)
      if (cut) {
        out.length -= cut
        break
      }
      const r = await this.step([best], initial.length + n, cache, crossK, crossV)
      logits = r.last
      cache = r.cache
    }
    const textTokens = out.filter((t) => t < meta.eot)
    const text = this.tok.decode(textTokens)
    let words: TimedWord[] | null = null
    if (opts.words && this.attnOutputs.length && textTokens.length) {
      words = refineWithEnergy(await this.align(initial, textTokens, crossK, crossV, Math.min(encFrames, Math.ceil(frames / 2)), language), pcm, WHISPER_RATE)
    }
    return { text, words, language, noSpeech, avgLogProb: out.length ? logSum / out.length : 0 }
  }

  private emptyCache(): { k: Tensor; v: Tensor } {
    const { ort } = this
    const dims = this.decoder.inputMetadata?.find?.((m) => m.name === 'in_n_layer_self_k_cache')
    const shape = (dims && 'shape' in dims ? (dims.shape as (number | string)[]) : []).map((d) => (typeof d === 'number' ? d : 1))
    const [L, , ctx, D] = shape.length === 4 ? shape : [this.meta.nTextLayer, 1, this.meta.nTextCtx, 0]
    if (!D) throw new Error('The speech model has an unexpected layout')
    const size = L * ctx * D
    return { k: new ort.Tensor('float32', new Float32Array(size), [L, 1, ctx, D]), v: new ort.Tensor('float32', new Float32Array(size), [L, 1, ctx, D]) }
  }

  private async step(tokens: number[], offset: number, cache: { k: Tensor; v: Tensor } | null, crossK: Tensor, crossV: Tensor, sotIndex?: number): Promise<{ last: Float32Array; sotRow?: Float32Array; cache: { k: Tensor; v: Tensor } }> {
    const { ort } = this
    const c = cache ?? this.emptyCache()
    const r = await this.decoder.run(
      {
        tokens: new ort.Tensor('int64', BigInt64Array.from(tokens.map(BigInt)), [1, tokens.length]),
        in_n_layer_self_k_cache: c.k,
        in_n_layer_self_v_cache: c.v,
        n_layer_cross_k: crossK,
        n_layer_cross_v: crossV,
        offset: new ort.Tensor('int64', BigInt64Array.from([BigInt(offset)]), [1])
      },
      ['logits', 'out_n_layer_self_k_cache', 'out_n_layer_self_v_cache']
    )
    const logits = r.logits.data as Float32Array
    const V = r.logits.dims[2]
    const n = r.logits.dims[1]
    return {
      last: logits.subarray((n - 1) * V, n * V),
      ...(sotIndex !== undefined ? { sotRow: logits.subarray(sotIndex * V, (sotIndex + 1) * V) } : {}),
      cache: { k: r.out_n_layer_self_k_cache, v: r.out_n_layer_self_v_cache }
    }
  }

  /** One forced pass over [initial, text, eot] that reads the cross-attention, then DTW. */
  private async align(initial: number[], text: number[], crossK: Tensor, crossV: Tensor, frames: number, language?: string): Promise<TimedWord[]> {
    const { ort } = this
    const seq = [...initial, ...text, this.meta.eot]
    const c = this.emptyCache()
    const r = await this.decoder.run(
      {
        tokens: new ort.Tensor('int64', BigInt64Array.from(seq.map(BigInt)), [1, seq.length]),
        in_n_layer_self_k_cache: c.k,
        in_n_layer_self_v_cache: c.v,
        n_layer_cross_k: crossK,
        n_layer_cross_v: crossV,
        offset: new ort.Tensor('int64', BigInt64Array.from([0n]), [1])
      },
      this.attnOutputs
    )
    // Each output: (1, heads, tokens, encoderFrames). The rows whose queries PREDICT the text tokens and the
    // end of text (positions initial.length - 1 … last text token), frames clipped to the audio and renormalized
    // (= softmax over the audio frames only, as timing.py does).
    const rows = text.length + 1
    const first = initial.length - 1
    const heads: Float32Array[] = []
    for (const name of this.attnOutputs) {
      const t = r[name]
      const [, H, T, F] = t.dims as number[]
      const data = t.data as Float32Array
      for (let h = 0; h < H; h++) {
        const w = new Float32Array(rows * frames)
        for (let i = 0; i < rows; i++) {
          const src = (h * T + first + i) * F
          let sum = 0
          for (let f = 0; f < frames; f++) sum += data[src + f]
          const k = sum > 0 ? 1 / sum : 1
          for (let f = 0; f < frames; f++) w[i * frames + f] = data[src + f] * k
        }
        heads.push(w)
      }
    }
    const matrix = alignmentMatrix(heads, rows, frames)
    const bounds = tokenBoundaries(matrix, rows, frames)
    const words = wordsFromTokens(
      text.map((t) => this.tok.bytes[t] ?? new Uint8Array()),
      bounds,
      language
    )
    return tidyWordTimes(words, frames * 0.02)
  }
}

/** Anything louder than a quiet room (−40 dBFS RMS over 100 ms)? */
export function hasSpeech(pcm: Float32Array, rate = WHISPER_RATE): boolean {
  const win = Math.round(rate * 0.1)
  for (let i = 0; i + win <= pcm.length; i += win) {
    let e = 0
    for (let j = i; j < i + win; j++) e += pcm[j] * pcm[j]
    if (Math.sqrt(e / win) > 0.01) return true
  }
  return false
}

/** Window result → caption segments (split after sentence ends), times offset by `off`. */
export function toSegments(r: Pick<WindowResult, 'text' | 'words'>, off: number, winLen: number, withWords: boolean): CaptionSegment[] {
  if (!r.words?.length) return [{ text: r.text, start: off, end: off + winLen }]
  const out: CaptionSegment[] = []
  let cur: TimedWord[] = []
  const flush = () => {
    if (!cur.length) return
    const text = cur.map((w) => w.text).join('')
    out.push({
      text,
      start: off + cur[0].start,
      end: off + Math.max(cur[cur.length - 1].end, cur[0].start),
      ...(withWords ? { words: cur.map((w) => ({ text: w.text, start: off + w.start, end: off + w.end })) } : {})
    })
    cur = []
  }
  for (const w of r.words) {
    cur.push(w)
    if (/[.!?。！？]["')\]]*$/.test(w.text.trim())) flush()
  }
  flush()
  return out
}
