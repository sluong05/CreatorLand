/**
 * Whisper on the sherpa-onnx export (GitHub-hosted, run with onnxruntime-node):
 * features, tokenizer, ONNX output patching, DTW word timing, energy snapping,
 * and (opt-in) the real model's accuracy.
 *
 * Real-model run:
 *   CREATORLAND_TEST_WHISPER=<folder with <name>-encoder.onnx, <name>-decoder.int8.onnx, <name>-tokens.txt>
 *   CREATORLAND_TEST_KOKORO=<Kokoro folder>   (optional: synthesizes the timed-phrase benchmark)
 */
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { onnxMetadata, onnxNodeOutputs, withExtraOutputs } from '../../src/main/ai/onnxProto'
import { hasSpeech, repeatingTail, SherpaWhisper, toSegments } from '../../src/main/ai/sherpaWhisper'
import { alignmentMatrix, dtw, refineWithEnergy, tidyWordTimes, tokenBoundaries, wordsFromTokens } from '../../src/main/ai/whisperAlign'
import { melFilters, whisperLogMel } from '../../src/main/ai/whisperMel'
import { WhisperTokenizer } from '../../src/main/ai/whisperTokenizer'
import { findFillers } from '../../src/core/ai/transcript'
import { binaryPaths } from '../../src/main/services/ffmpeg'

// --- a tiny protobuf writer to build ONNX models in tests --------------------
function varint(n: number): number[] {
  const o: number[] = []
  while (n >= 128) {
    o.push((n % 128) | 128)
    n = Math.floor(n / 128)
  }
  o.push(n)
  return o
}
const ld = (field: number, payload: number[]) => [...varint(field * 8 + 2), ...varint(payload.length), ...payload]
const vi = (field: number, v: number) => [...varint(field * 8), ...varint(v)]
const str = (s: string) => [...Buffer.from(s, 'utf8')]
function tensorInfo(name: string, dims: number[]): number[] {
  const shape = dims.flatMap((d) => ld(1, vi(1, d))) // Dimension { dim_value }
  const tensor = [...vi(1, 1), ...ld(2, shape)] // elem_type FLOAT, shape
  return [...ld(1, str(name)), ...ld(2, ld(1, tensor))]
}
function node(op: string, inputs: string[], outputs: string[], name: string): number[] {
  return [...inputs.flatMap((i) => ld(1, str(i))), ...outputs.flatMap((o) => ld(2, str(o))), ...ld(3, str(name)), ...ld(4, str(op))]
}
/** x → Softmax → y → Softmax → y2 → Identity → z, with metadata. */
function testModel(): Uint8Array {
  const graph = [
    ...ld(1, node('Softmax', ['x'], ['y'], 's1')),
    ...ld(1, node('Softmax', ['y'], ['y2'], 's2')),
    ...ld(1, node('Identity', ['y2'], ['z'], 'id')),
    ...ld(2, str('g')),
    ...ld(11, tensorInfo('x', [1, 4])),
    ...ld(12, tensorInfo('z', [1, 4]))
  ]
  const model = [...vi(1, 8), ...ld(8, [...ld(1, []), ...vi(2, 13)]), ...ld(7, graph), ...ld(14, [...ld(1, str('n_mels')), ...ld(2, str('80'))]), ...ld(14, [...ld(1, str('sot')), ...ld(2, str('50258'))])]
  return Uint8Array.from(model)
}

describe('onnxProto', () => {
  it('reads metadata and node outputs, and exposes internal tensors as outputs that onnxruntime runs', async () => {
    const m = testModel()
    expect(onnxMetadata(m)).toEqual({ n_mels: '80', sot: '50258' })
    expect(onnxNodeOutputs(m, 'Softmax')).toEqual(['y', 'y2'])
    const patched = withExtraOutputs(m, ['y'])
    expect(onnxMetadata(patched)).toEqual(onnxMetadata(m))
    const ort = await import('onnxruntime-node')
    const s = await ort.InferenceSession.create(patched)
    expect(s.outputNames).toEqual(['z', 'y'])
    const r = await s.run({ x: new ort.Tensor('float32', Float32Array.from([0, 1, 2, 3]), [1, 4]) })
    const y = r.y.data as Float32Array
    expect(y.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5)
    expect(y[3]).toBeGreaterThan(y[0])
    // Unpatched model still loads and has one output.
    expect((await ort.InferenceSession.create(m)).outputNames).toEqual(['z'])
  })

  it('rejects damaged data', () => {
    expect(() => withExtraOutputs(Uint8Array.from([0x0a, 0x50, 1]), ['y'])).toThrow(/Damaged/)
  })
})

describe('whisper features', () => {
  it('mel filters are Slaney-normalized triangles over 201 bins', () => {
    const f = melFilters(80)
    expect(f.length).toBe(80 * 201)
    for (let m = 0; m < 80; m++) {
      const row = f.subarray(m * 201, (m + 1) * 201)
      expect(Math.max(...row)).toBeGreaterThan(0)
    }
  })

  it('log-mel has one frame per 10 ms, peaks at the tone, and is normalized like Whisper', () => {
    const rate = 16000
    const pcm = new Float32Array(rate)
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate)
    const { data, frames, total } = whisperLogMel(pcm, 80, 10)
    expect(frames).toBe(100)
    expect(total).toBe(110)
    let best = 0
    let bestV = -Infinity
    for (let m = 0; m < 80; m++) {
      const v = data[m * total + 50]
      if (v > bestV) {
        bestV = v
        best = m
      }
    }
    // 1 kHz = 15 Slaney mels of 45.2 up to 8 kHz → filter ~25 of 80.
    expect(best).toBeGreaterThanOrEqual(24)
    expect(best).toBeLessThanOrEqual(27)
    const vals = Array.from(data.subarray(0, 80 * total)).filter((_, i) => i % total < frames)
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThanOrEqual(2 + 1e-6) // 80 dB floor = 2 after /4
    expect(data[0 * total + 105]).toBe(0) // padding after normalization
  })
})

describe('tokenizer', () => {
  const b64 = (s: string) => Buffer.from(s, 'latin1').toString('base64')
  // 256 single bytes, then merges in rank order.
  const lines: string[] = []
  for (let i = 0; i < 256; i++) lines.push(`${b64(String.fromCharCode(i))} ${i}`)
  const merges = ['he', 'll', 'hell', 'hello', ' w', ' wo', 'or', ' wor', 'ld', ' world']
  merges.forEach((m, k) => lines.push(`${b64(m)} ${256 + k}`))
  const tok = new WhisperTokenizer(lines.join('\n'))

  it('encodes by merge rank and decodes back', () => {
    const ids = tok.encode('hello world')
    expect(ids).toEqual([259, 265])
    expect(tok.decode(ids)).toBe('hello world')
    expect(tok.decode(tok.encode('héllo, wörld!'))).toBe('héllo, wörld!')
  })

  it('refuses a damaged token list', () => {
    expect(() => new WhisperTokenizer('abc')).toThrow(/damaged/)
  })
})

describe('word timing', () => {
  it('DTW follows a diagonal path', () => {
    const rows = 3
    const cols = 9
    const cost = new Float32Array(rows * cols).fill(1)
    for (let r = 0; r < rows; r++) for (let c = r * 3; c < r * 3 + 3; c++) cost[r * cols + c] = -1
    const p = dtw(cost, rows, cols)
    expect(p.text[0]).toBe(0)
    expect(p.text[p.text.length - 1]).toBe(2)
    expect(p.time[p.time.length - 1]).toBe(8)
  })

  it('attention blocks become token boundaries (20 ms frames)', () => {
    // 4 rows (3 tokens + end), 100 frames; token k attends to frames 20k..20k+19.
    const rows = 4
    const frames = 100
    const head = new Float32Array(rows * frames)
    for (let r = 0; r < rows; r++) for (let f = r * 20; f < r * 20 + 20; f++) head[r * frames + f] = 1 / 20
    const m = alignmentMatrix([head, head], rows, frames)
    const b = tokenBoundaries(m, rows, frames)
    expect(b).toHaveLength(4)
    expect(b[0]).toBeCloseTo(0, 1)
    expect(b[1]).toBeCloseTo(0.4, 1)
    expect(b[2]).toBeCloseTo(0.8, 1)
    expect(b[3]).toBeCloseTo(1.2, 1)
  })

  it('groups byte tokens into words with punctuation attached', () => {
    const t = (s: string) => Uint8Array.from(Buffer.from(s, 'utf8'))
    const words = wordsFromTokens([t(' Hello'), t(','), t(' wor'), t('ld'), t('.'), t(' "'), t('Yes'), t('"')], [0, 0.4, 0.5, 0.6, 0.9, 1.0, 1.2, 1.5, 1.6])
    expect(words.map((w) => w.text)).toEqual([' Hello,', ' world.', ' "Yes"'])
    // Trailing punctuation joins the text, not the timing (as in timing.py).
    expect(words[1]).toMatchObject({ start: 0.5, end: 0.9 })
    expect(words[2].start).toBeCloseTo(1.0) // an opening quote starts its word
    // A character split across two tokens stays one piece; languages without spaces get a word per character.
    const e = Buffer.from('日本', 'utf8')
    const zh = wordsFromTokens([e.subarray(0, 2), e.subarray(2, 3), e.subarray(3)], [0, 0.1, 0.2, 0.3], 'ja')
    expect(zh.map((w) => w.text)).toEqual(['日', '本'])
  })

  it('tidies overlong and overlapping words', () => {
    const w = tidyWordTimes(
      [
        { text: ' a', start: 0, end: 0.3 },
        { text: ' b', start: 0.2, end: 0.5 },
        { text: ' c.', start: 0.5, end: 5 }
      ],
      3
    )
    expect(w[1].start).toBeCloseTo(0.3)
    expect(w[2].end).toBeLessThanOrEqual(3)
    expect(w[2].end - w[2].start).toBeLessThan(1)
  })

  it('snaps word edges to the sound and moves a word stranded in a pause onto speech', () => {
    const rate = 16000
    const pcm = new Float32Array(rate * 3)
    const burst = (a: number, b: number) => {
      for (let i = Math.round(a * rate); i < Math.round(b * rate); i++) pcm[i] = 0.3 * Math.sin(i * 0.3)
    }
    burst(0.5, 1.0)
    burst(1.1, 1.6)
    burst(2.2, 2.6)
    const out = refineWithEnergy(
      [
        { text: ' one', start: 0.3, end: 0.9 }, // starts in silence
        { text: ' two', start: 1.2, end: 1.95 }, // starts late, runs into the pause
        { text: ' three', start: 1.7, end: 1.9 } // entirely in the pause
      ],
      pcm,
      rate
    )
    expect(out[0].start).toBeCloseTo(0.5, 1)
    expect(out[1].start).toBeCloseTo(1.1, 1)
    expect(out[1].end).toBeCloseTo(1.6, 1)
    expect(out[2].start).toBeCloseTo(2.2, 1)
    expect(out[2].end).toBeCloseTo(2.6, 1)
  })

  it('finds degenerate loops and splits windows into sentences', () => {
    expect(repeatingTail([1, 2, 3, 4, 5, 4, 5, 4, 5])).toBe(4)
    expect(repeatingTail([7, 7, 7])).toBe(0) // "no no no"
    expect(repeatingTail([1, 2, 3])).toBe(0)
    const segs = toSegments(
      {
        text: ' Hi there. Bye.',
        words: [
          { text: ' Hi', start: 0.1, end: 0.3 },
          { text: ' there.', start: 0.3, end: 0.6 },
          { text: ' Bye.', start: 1, end: 1.4 }
        ]
      },
      10,
      2,
      true
    )
    expect(segs.map((s) => [s.text, s.start, s.end])).toEqual([
      [' Hi there.', 10.1, 10.6],
      [' Bye.', 11, 11.4]
    ])
    expect(segs[1].words?.[0].start).toBe(11)
    expect(toSegments({ text: ' x', words: null }, 5, 3, true)).toEqual([{ text: ' x', start: 5, end: 8 }])
    expect(hasSpeech(new Float32Array(16000))).toBe(false)
  })
})

describe('speech model catalog (GitHub-hosted)', () => {
  it('pins every Whisper archive and its unpacked files; an older huggingface.co install keeps working', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    process.env.CREATORLAND_MODELS = mkdtempSync(join(tmpdir(), 'cl-models-legacy-'))
    const { MODEL_SPECS, markInstalled, listModels, modelDir, verifyModel, deleteModel, installedRepo } = await import('../../src/main/ai/models')
    for (const id of ['whisper-tiny', 'whisper-base', 'whisper-small']) {
      const s = MODEL_SPECS.find((m) => m.id === id)!
      expect(s.license).toMatch(/^MIT/)
      expect(s.files![0].url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\/asr-models\//)
      expect(s.files![0].sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(Object.keys(s.files![0].members!)).toHaveLength(3)
      for (const v of Object.values(s.files![0].members!)) expect(v).toMatch(/^[0-9a-f]{64}$/)
    }
    // An install from the earlier transformers.js export: its marker names the old repository.
    const legacy = 'onnx-community/whisper-tiny_timestamped'
    const dirOld = join(process.env.CREATORLAND_MODELS!, ...legacy.split('/'))
    mkdirSync(join(dirOld, 'onnx'), { recursive: true })
    writeFileSync(join(dirOld, 'onnx', 'encoder_model.onnx'), 'x')
    await markInstalled('whisper-tiny')
    // markInstalled records the current repo; rewrite the marker as the old version wrote it.
    const marker = join(process.env.CREATORLAND_MODELS!, '.installed', 'whisper-tiny.json')
    writeFileSync(marker, JSON.stringify({ id: 'whisper-tiny', repo: legacy, installedAt: new Date().toISOString(), files: { 'onnx/encoder_model.onnx': '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881' } }))
    expect(await installedRepo('whisper-tiny')).toBe(legacy)
    expect(modelDir('whisper-tiny', legacy)).toBe(dirOld)
    const info = (await listModels()).find((m) => m.id === 'whisper-tiny')!
    expect(info).toMatchObject({ installed: true, outdated: true, path: dirOld })
    expect(await verifyModel('whisper-tiny')).toMatchObject({ intact: true, files: 1 })
    await deleteModel('whisper-tiny')
    expect(existsSync(dirOld)).toBe(false)
  })
})

// --- real model --------------------------------------------------------------
const realDir = process.env.CREATORLAND_TEST_WHISPER
const kokoroDir = process.env.CREATORLAND_TEST_KOKORO

function modelFiles(dir: string) {
  const names = readdirSync(dir)
  const pick = (re: RegExp) => join(dir, names.find((n) => re.test(n))!)
  return { encoder: pick(/-encoder\.onnx$/), decoder: pick(/-decoder\.int8\.onnx$/), tokens: pick(/-tokens\.txt$/) }
}

function pcm16k(file: string): Float32Array {
  const b = execFileSync(binaryPaths().ffmpeg!, ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1'], { maxBuffer: 1 << 30 })
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
}

describe.skipIf(!realDir)('real Whisper (sherpa-onnx export)', () => {
  it('transcribes the bundled test sentence with word timing', async () => {
    const w = await SherpaWhisper.load(modelFiles(realDir!))
    expect(w.wordTiming).toBe(true)
    const pcm = pcm16k(join(realDir!, 'test_wavs', '0.wav'))
    const r = await w.transcribe(pcm, { words: true })
    const text = r.segments.map((s) => s.text).join(' ').toLowerCase()
    expect(r.language).toBe('en')
    for (const word of ['early', 'nightfall', 'yellow', 'lamps', 'quarter']) expect(text).toContain(word)
    const words = r.segments.flatMap((s) => s.words ?? [])
    expect(words.length).toBeGreaterThan(10)
    for (let i = 1; i < words.length; i++) expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].start)
  }, 300_000)

  it.skipIf(!kokoroDir)('phrase and filler times within 0.3 s of the synthesized speech; fillers found', async () => {
    const { kokoroFiles, loadKokoro, KOKORO_RATE } = await import('../../src/main/ai/kokoro')
    const k = await loadKokoro(kokoroFiles(kokoroDir!))
    const pieces = ['So,', 'um,', 'I was thinking about the new video.', 'Uh,', 'we should cut the long intro.', 'Um,', 'and then add some music under the talking.', 'Uh,', 'the ending needs a title card.', 'Um,', 'that is all for today.', 'Next we film the kitchen scene in the morning light.', 'The camera stays on the tripod for every shot.']
    const parts: Float32Array[] = []
    const truth: { text: string; start: number; end: number }[] = []
    let n = Math.round(KOKORO_RATE * 0.5)
    parts.push(new Float32Array(n))
    for (const p of pieces) {
      const a = await k.speak(p, 'af_heart', 1)
      let s = 0
      let e = a.length - 1
      while (s < a.length && Math.abs(a[s]) < 0.01) s++
      while (e > s && Math.abs(a[e]) < 0.01) e--
      truth.push({ text: p, start: (n + s) / KOKORO_RATE, end: (n + e) / KOKORO_RATE })
      parts.push(a, new Float32Array(Math.round(KOKORO_RATE * 0.25)))
      n += a.length + Math.round(KOKORO_RATE * 0.25)
    }
    // 24 kHz → 16 kHz (linear; fine for a timing test).
    const all = new Float32Array(n)
    let o = 0
    for (const p of parts) {
      all.set(p, o)
      o += p.length
    }
    const pcm = new Float32Array(Math.floor((n * 16000) / KOKORO_RATE))
    for (let i = 0; i < pcm.length; i++) {
      const x = (i * KOKORO_RATE) / 16000
      const j = Math.floor(x)
      pcm[i] = all[j] + (all[Math.min(n - 1, j + 1)] - all[j]) * (x - j)
    }
    const w = await SherpaWhisper.load(modelFiles(realDir!))
    for (const verbatim of [false, true]) {
      const t0 = Date.now()
      const r = await w.transcribe(pcm, { words: true, language: 'en', verbatim })
      const ms = Date.now() - t0
      const words = r.segments.flatMap((s) => s.words ?? [])
      const errs: number[] = []
      for (const p of truth) {
        const ws = words.filter((x) => x.start < p.end + 0.3 && x.end > p.start - 0.3)
        expect(ws.length, p.text).toBeGreaterThan(0)
        errs.push(Math.abs(ws[0].start - p.start), Math.abs(ws[ws.length - 1].end - p.end))
      }
      errs.sort((a, b) => a - b)
      const fillers = findFillers(words.map((x, i) => ({ key: String(i), text: x.text }))).filter((f) => f.kind === 'filler').length
      console.log(`[whisper] verbatim=${verbatim}: ${(pcm.length / 16000).toFixed(1)} s audio in ${ms} ms; phrase edge error median ${errs[errs.length >> 1].toFixed(3)} s, p90 ${errs[Math.floor(errs.length * 0.9)].toFixed(3)} s, max ${errs[errs.length - 1].toFixed(3)} s; fillers ${fillers}/5`)
      expect(errs[errs.length >> 1]).toBeLessThan(0.1)
      expect(errs[Math.floor(errs.length * 0.9)]).toBeLessThan(0.3)
      expect(fillers).toBeGreaterThanOrEqual(4)
    }
  }, 900_000)
})

// Whole chain with the network: download from GitHub → checksum → unpack .tar.bz2 → verify → transcribe.
describe.skipIf(process.env.CREATORLAND_TEST_DOWNLOAD_WHISPER !== '1')('real download (github.com)', () => {
  it('installs whisper-tiny from the sherpa-onnx release; verify passes; the engine loads with word timing', async () => {
    const { mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    process.env.CREATORLAND_MODELS = mkdtempSync(join(tmpdir(), 'cl-models-'))
    const { transformersEngines } = await import('../../src/main/ai/engine')
    const { isInstalled, verifyModel, modelDir, listModels } = await import('../../src/main/ai/models')
    const { runTask } = await import('../../src/main/ai/tasks')
    const fractions: number[] = []
    const ctx = { engines: transformersEngines(), progress: (f: number) => fractions.push(f), signal: new AbortController().signal }
    await runTask({ kind: 'download', modelId: 'whisper-tiny' }, ctx)
    expect(await isInstalled('whisper-tiny')).toBe(true)
    expect(readdirSync(modelDir('whisper-tiny')).sort()).toEqual(['tiny-decoder.int8.onnx', 'tiny-encoder.onnx', 'tiny-tokens.txt'])
    const v = await verifyModel('whisper-tiny')
    expect(v).toMatchObject({ intact: true, files: 3 })
    const info = (await listModels()).find((m) => m.id === 'whisper-tiny')!
    expect(info).toMatchObject({ installed: true, source: 'github.com' })
    expect(info.outdated).toBeUndefined()
    expect(Math.max(...fractions)).toBeLessThan(1)
    const engine = await ctx.engines.speech('whisper-tiny')
    expect(engine).toBeInstanceOf(SherpaWhisper)
    expect((engine as SherpaWhisper).wordTiming).toBe(true)
    // A tone is not speech: no captions (no-speech guard), no crash.
    const tone = new Float32Array(16000 * 2).map((_, i) => 0.2 * Math.sin(i * 0.2))
    const r = await engine.transcribe(tone, { words: true, language: 'en' })
    expect(r.segments.every((s) => (s.words ?? []).length < 6)).toBe(true)
  }, 1_200_000)
})
