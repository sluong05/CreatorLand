/**
 * The heavy AI jobs: download a model, transcribe speech, cut out people,
 * track the subject for auto reframe. They run inside the AI worker process
 * (see worker.ts) with the real engines, and directly in unit tests with fake
 * engines, so this file has no Electron imports.
 */
import { createHash } from 'node:crypto'
import { rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { NEURAL_VOICE_PREFIX } from '../../shared/ai'
import type { AiJobResult, AiJobSpec, AiModelId, CaptionSegment, ReframeSampleOut } from '../../shared/ai'
import { produceAtomically } from '../media/cache'
import { probeMedia } from '../media/probe'
import type { Engines, MattingEngine } from './engine'
import { installedRepo, isInstalled, markInstalled, modelSource, modelSpec, modelsDir } from './models'
import { quietestCut } from './pcmCuts'
import { PersonMatter } from './personMatte'
import { enhancePcmFile } from './enhanceTask'
import { separatePcmFile } from './separateTask'
import { KOKORO_RATE, KOKORO_VOICES, wavBytes } from './kokoro'

export { quietestCut }
import { CancelledError, generatedDir, readFrames, readPcm16k, workingSize, writeFrames } from './streams'

export interface TaskContext {
  engines: Engines
  progress(fraction: number, detail?: string): void
  signal: AbortSignal
}

/** Transcribe in blocks so memory stays bounded on long recordings and progress is meaningful. */
export const CAPTION_BLOCK_SECONDS = 300

export async function runTask(spec: AiJobSpec, ctx: TaskContext): Promise<AiJobResult> {
  switch (spec.kind) {
    case 'download':
      return downloadTask(spec.modelId, ctx)
    case 'captions':
      return captionsTask(spec, ctx)
    case 'cutout':
      return cutoutTask(spec, ctx)
    case 'reframe':
      return reframeTask(spec, ctx)
    case 'translate':
      return translateTask(spec, ctx)
    case 'tts':
      return neuralSpeechTask(spec, ctx)
    case 'enhance': {
      await requireModel('deepfilternet3')
      ctx.progress(0.01, 'Loading voice model')
      const run = await ctx.engines.enhancer()
      await enhancePcmFile(spec.input, spec.output, spec.frames, run, spec.strength, (f) => ctx.progress(0.02 + 0.97 * f, 'Removing background noise'), ctx.signal)
      return { kind: 'enhance', path: spec.output }
    }
    case 'separate': {
      await requireModel('spleeter-2stems')
      ctx.progress(0.01, 'Loading vocal isolation model')
      const run = await ctx.engines.separator()
      const what = spec.stem === 'vocals' ? 'Isolating the voice' : 'Removing vocals'
      await separatePcmFile(spec.input, spec.output, spec.frames, spec.stem, run, (f) => ctx.progress(0.02 + 0.97 * f, what), ctx.signal)
      return { kind: 'separate', path: spec.output }
    }
    default:
      throw new Error(`The AI worker does not run ${spec.kind} jobs`)
  }
}

async function downloadTask(modelId: AiModelId, ctx: TaskContext): Promise<AiJobResult> {
  const spec = modelSpec(modelId)
  ctx.progress(0, `Connecting to ${modelSource(spec)} for ${spec.label}`)
  const previous = (await isInstalled(spec.id)) ? await installedRepo(spec.id) : null
  await ctx.engines.download(spec.id, (f, d) => ctx.progress(f, d))
  if (ctx.signal.aborted) throw new CancelledError()
  await markInstalled(spec.id)
  // Updating an outdated speech model: the old export's files are no longer used.
  if (previous && previous !== spec.repo) await rm(join(modelsDir(), ...previous.split('/')), { recursive: true, force: true }).catch(() => undefined)
  return { kind: 'download', modelId: spec.id }
}

/** Kokoro neural text to speech → 24 kHz WAV in Generated/Speech (same naming as the macOS voices). */
async function neuralSpeechTask(spec: Extract<AiJobSpec, { kind: 'tts' }>, ctx: TaskContext): Promise<AiJobResult> {
  const voice = (spec.voice ?? '').startsWith(NEURAL_VOICE_PREFIX) ? spec.voice!.slice(NEURAL_VOICE_PREFIX.length) : ''
  if (!KOKORO_VOICES.some((v) => v.id === voice)) throw new Error('Unknown voice')
  const clean = spec.text.replace(/\s+/g, ' ').trim()
  if (!clean) throw new Error('Type some text to read out')
  if (clean.length > 20_000) throw new Error('Text is too long (20,000 characters max)')
  await requireModel('kokoro-82m')
  const out = join(generatedDir('Speech'), generatedName(clean.slice(0, 40), 'speech', [clean, spec.voice, spec.rate ?? 1], 'wav'))
  return {
    kind: 'tts',
    path: await produceAtomically(out, async (tmp) => {
      ctx.progress(0.02, 'Loading voice')
      const engine = await ctx.engines.kokoro()
      const audio = await engine.speak(clean, voice, spec.rate ?? 1, ctx.signal, (f) => ctx.progress(0.05 + 0.9 * f, 'Speaking'))
      if (ctx.signal.aborted) throw new CancelledError()
      await writeFile(tmp, wavBytes(audio, KOKORO_RATE))
    })
  }
}

/** Texts per model call: keeps progress moving and memory bounded. */
const TRANSLATE_BATCH = 8

async function translateTask(spec: Extract<AiJobSpec, { kind: 'translate' }>, ctx: TaskContext): Promise<AiJobResult> {
  if (modelSpec(spec.modelId).purpose !== 'translate') throw new Error('Choose a translation model')
  await requireModel(spec.modelId)
  ctx.progress(0.01, 'Loading translation model')
  const engine = await ctx.engines.translator(spec.modelId)
  const out: string[] = []
  for (let i = 0; i < spec.texts.length; i += TRANSLATE_BATCH) {
    if (ctx.signal.aborted) throw new CancelledError()
    const batch = spec.texts.slice(i, i + TRANSLATE_BATCH)
    const r = await engine.translate(batch.map((t) => t.replace(/\s*\n\s*/g, ' ').trim()))
    if (r.length !== batch.length) throw new Error('The translation model returned the wrong number of lines')
    out.push(...r.map((t) => t.trim()))
    ctx.progress(0.05 + 0.94 * (out.length / spec.texts.length), `Translating caption ${out.length} of ${spec.texts.length}`)
  }
  return { kind: 'translate', texts: out }
}

async function requireModel(id: AiModelId): Promise<void> {
  if (!(await isInstalled(id))) throw new Error(`${modelSpec(id).label} is not downloaded yet. Download it in the AI panel first.`)
}

async function captionsTask(spec: Extract<AiJobSpec, { kind: 'captions' }>, ctx: TaskContext): Promise<AiJobResult> {
  if (modelSpec(spec.modelId).purpose !== 'speech') throw new Error('Choose a speech model for captions')
  await requireModel(spec.modelId)
  ctx.progress(0.01, 'Loading speech model')
  const engine = await ctx.engines.speech(spec.modelId)
  const total = spec.span.duration / 1e6
  const segments: CaptionSegment[] = []
  let language: string | undefined
  let pos = 0 // seconds into the span
  while (pos < total - 0.05) {
    if (ctx.signal.aborted) throw new CancelledError()
    const want = Math.min(CAPTION_BLOCK_SECONDS + 10, total - pos)
    ctx.progress(0.03 + 0.95 * (pos / total), 'Reading audio')
    const pcm = await readPcm16k(spec.span.path, spec.span.start + pos * 1e6, want * 1e6, ctx.signal)
    if (pcm.length < 1600) break
    // Cut the block in a pause near its end (unless it's the last block).
    const last = pos + want >= total - 0.05
    const cut = last ? pcm.length : quietestCut(pcm, (CAPTION_BLOCK_SECONDS - 10) * 16000, pcm.length)
    const block = pcm.subarray(0, cut)
    ctx.progress(0.03 + 0.95 * (pos / total), `Transcribing ${fmt(pos)}–${fmt(pos + cut / 16000)} of ${fmt(total)}`)
    const r = await engine.transcribe(block, { language: spec.language, translate: spec.translate, words: true, ...(spec.verbatim ? { verbatim: true } : {}) })
    language ??= r.language
    const blockLen = cut / 16000
    for (const s of r.segments) {
      if (!s.text.trim()) continue
      const start = Math.min(blockLen, s.start)
      const end = s.end === null ? null : Math.min(blockLen, s.end)
      const seg: CaptionSegment = { text: s.text, start: pos + start, end: end === null ? null : pos + end }
      if (s.words?.length) seg.words = s.words.map((w) => ({ text: w.text, start: pos + Math.min(blockLen, w.start), end: pos + Math.min(blockLen, w.end) }))
      segments.push(seg)
    }
    if (last || cut <= 0) break
    pos += blockLen
  }
  return { kind: 'captions', segments, seconds: total, language, wordTimes: segments.length > 0 && segments.every((s) => s.words?.length) }
}

function fmt(s: number): string {
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

/** Output name for a generated file: readable source name + short hash of the inputs. */
export function generatedName(sourcePath: string, tag: string, parts: unknown[], ext: string): string {
  const h = createHash('sha1').update(JSON.stringify([sourcePath, tag, ...parts])).digest('hex').slice(0, 10)
  const base = basename(sourcePath, extname(sourcePath)).replace(/[^\w\- ]+/g, '').slice(0, 60) || 'clip'
  return `${base} (${tag}) ${h}.${ext}`
}

/** Bumped when cutouts get better, so an old cutout of the same clip isn't reused. 2 = person-focused crops (personMatte.ts). */
export const CUTOUT_VERSION = 2

/**
 * Blend this frame's matte with the previous one where they barely differ,
 * which removes edge flicker without ghosting. `smoothing` (0..1, default
 * 0.25) is the weight of the previous frame; larger values steady the edges
 * more (MK-013), and the change threshold grows with it so real movement still
 * passes through unblended.
 */
export function stabilizeMatte(cur: Uint8Array, prev: Uint8Array | null, smoothing = 0.25): Uint8Array {
  if (!prev || !(smoothing > 0)) return cur
  const k = Math.min(0.85, smoothing)
  const limit = 48 + Math.round(48 * Math.max(0, (k - 0.25) / 0.6))
  const out = new Uint8Array(cur.length)
  for (let i = 0; i < cur.length; i++) {
    const a = cur[i]
    const b = prev[i]
    out[i] = Math.abs(a - b) < limit ? Math.round(a * (1 - k) + b * k) : a
  }
  return out
}

/** Installed general-object model to use (best first), or null. */
export async function objectModel(): Promise<AiModelId | null> {
  for (const id of ['isnet-general', 'u2netp'] as const) if (await isInstalled(id)) return id
  return null
}

async function cutoutTask(spec: Extract<AiJobSpec, { kind: 'cutout' }>, ctx: TaskContext): Promise<AiJobResult> {
  const object = spec.subject === 'object'
  const objModel = object ? await objectModel() : null
  if (object && !objModel) throw new Error('Download an object cutout model (ISNet or U²-Net) in the AI panel first.')
  if (!object) await requireModel('modnet')
  const smoothing = spec.smoothing ?? 0.25
  const probe = await probeMedia(spec.span.path)
  if (!probe.hasVideo || !probe.width || !probe.height) throw new Error('This file has no picture to cut out')
  const image = spec.image ?? probe.kind === 'image'
  const st = await stat(spec.span.path)
  const swap = probe.rotation === 90 || probe.rotation === 270
  const dispW = swap ? probe.height : probe.width
  const dispH = swap ? probe.width : probe.height
  const full = !!spec.sourceSize
  const { width, height } = workingSize(dispW, dispH, image || full ? 4096 : 1920)
  const fps = image ? 1 : Math.min(60, Math.max(1, Math.round((probe.fps ?? 30) * 1000) / 1000))
  // People cutouts keep their old names (cached results stay valid); other settings are part of the name.
  const extra = [...(object || smoothing !== 0.25 ? [object ? objModel : 'people', smoothing] : []), ...(full ? ['src'] : [])]
  const out = join(generatedDir('Cutouts'), generatedName(spec.span.path, 'cutout', [st.size, st.mtimeMs, spec.span.start, spec.span.duration, width, height, CUTOUT_VERSION, ...extra], image ? 'png' : 'webm'))
  ctx.progress(0.01, object ? 'Loading object cutout model' : 'Loading person cutout model')
  const engine: MattingEngine = object ? await ctx.engines.objectMatting(objModel!) : await ctx.engines.matting()
  const totalFrames = image ? 1 : Math.max(1, Math.round((spec.span.duration / 1e6) * fps))
  await produceAtomically(out, async (tmp) => {
    const src = readFrames(spec.span.path, { startUs: spec.span.start, durUs: spec.span.duration, width, height, fps: image ? undefined : fps, image, orientation: probe.orientation, signal: ctx.signal })
    const sink = writeFrames(tmp, { width, height, fps, image, signal: ctx.signal, ...(image || full || !probe.hasAudio ? {} : { audioFrom: { path: spec.span.path, startUs: spec.span.start, durUs: spec.span.duration } }) })
    let prev: Uint8Array | null = null
    let n = 0
    // Person-focused passes: reliable on wide shots where the person is small (see personMatte.ts).
    // Any object: one full-frame pass of the salient-object model.
    const matter = object ? engine : new PersonMatter(engine, { keepFrames: Math.round(fps) })
    try {
      for await (const frame of src.frames()) {
        if (ctx.signal.aborted) throw new CancelledError()
        const alpha = stabilizeMatte(await matter.matte(frame, width, height), prev, smoothing)
        prev = alpha
        for (let i = 0, j = 3; i < alpha.length; i++, j += 4) frame[j] = alpha[i]
        await sink.write(frame)
        n++
        if (n % 5 === 0 || image) ctx.progress(0.02 + 0.96 * Math.min(1, n / totalFrames), `Cutting out frame ${n} of ${totalFrames}`)
      }
      if (n === 0) throw new Error('No frames could be read from this clip')
      await sink.finish()
    } catch (e) {
      await sink.finish().catch(() => undefined)
      throw e
    }
  })
  return { kind: 'cutout', path: out, width, height }
}

/** Weighted centre of a per-pixel weight map (0..255) and how much of the frame it covers. */
export function weightedCenter(w: Uint8Array, width: number, height: number, threshold = 0): { x: number; y: number; mass: number } {
  let sx = 0
  let sy = 0
  let sum = 0
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const v = w[i] > threshold ? w[i] : 0
      if (!v) continue
      sx += v * x
      sy += v * y
      sum += v
    }
  }
  if (!sum) return { x: 0.5, y: 0.5, mass: 0 }
  return { x: (sx / sum + 0.5) / width, y: (sy / sum + 0.5) / height, mass: sum / (255 * width * height) }
}

/** Per-pixel motion between two RGBA frames as 0..255 (largest colour-channel change; small changes ignored as noise). */
export function motionMap(a: Uint8Array, b: Uint8Array): Uint8Array {
  const n = a.length / 4
  const out = new Uint8Array(n)
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const d = Math.max(Math.abs(a[j] - b[j]), Math.abs(a[j + 1] - b[j + 1]), Math.abs(a[j + 2] - b[j + 2]))
    out[i] = d < 24 ? 0 : Math.min(255, d * 2)
  }
  return out
}

async function reframeTask(spec: Extract<AiJobSpec, { kind: 'reframe' }>, ctx: TaskContext): Promise<AiJobResult> {
  const probe = await probeMedia(spec.span.path)
  if (!probe.hasVideo || !probe.width || !probe.height) throw new Error('Auto reframe needs a video clip')
  const swap = probe.rotation === 90 || probe.rotation === 270
  const dispW = swap ? probe.height : probe.width
  const dispH = swap ? probe.width : probe.height
  const person = await isInstalled('modnet')
  // Without the person model, an installed general-object model finds the main subject (AI-009).
  const objModel = person ? null : await objectModel()
  const rate = Math.min(10, Math.max(1, spec.samplesPerSecond ?? 4))
  const { width, height } = workingSize(dispW, dispH, person || objModel ? 512 : 160)
  ctx.progress(0.01, person ? 'Loading person model' : objModel ? 'Loading object cutout model' : 'Tracking motion (download the person cutout model for better tracking)')
  const engine = person ? await ctx.engines.matting() : objModel ? await ctx.engines.objectMatting(objModel) : null
  const total = Math.max(1, Math.round((spec.span.duration / 1e6) * rate))
  const src = readFrames(spec.span.path, { startUs: spec.span.start, durUs: spec.span.duration, width, height, fps: rate, signal: ctx.signal })
  const samples: ReframeSampleOut[] = []
  let prev: Uint8Array | null = null
  let n = 0
  for await (const frame of src.frames()) {
    if (ctx.signal.aborted) throw new CancelledError()
    const t = spec.span.start / 1e6 + n / rate
    let c: { x: number; y: number; mass: number }
    if (engine) {
      c = weightedCenter(await engine.matte(frame, width, height), width, height, 96)
      samples.push({ t, x: c.x, y: c.y, weight: Math.min(1, c.mass * 8) })
    } else {
      if (prev) {
        c = weightedCenter(motionMap(prev, frame), width, height)
        samples.push({ t, x: c.x, y: c.y, weight: Math.min(1, c.mass * 25) })
      }
      prev = frame
    }
    n++
    if (n % 4 === 0) ctx.progress(0.02 + 0.96 * Math.min(1, n / total), `Finding the subject (${n}/${total})`)
  }
  return { kind: 'reframe', samples, width: dispW, height: dispH, method: person ? 'person' : objModel ? 'object' : 'motion' }
}
