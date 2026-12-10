/**
 * Optional neural text to speech: Kokoro-82M (Apache-2.0, int8 ONNX export
 * from kokoro-onnx, MIT) with misaki's American English lexicons for the
 * phonemes (core/ai/g2p.ts; no eSpeak). Runs in the AI worker only.
 * Output: 24 kHz mono float samples.
 */
import { readFile } from 'node:fs/promises'
import { inflateRawSync } from 'node:zlib'
import { join } from 'node:path'
import { Lexicon, phonemize, splitForSpeech, type LexiconData } from '../../core/ai/g2p'
import { KOKORO_FILE_NAMES } from './kokoroFiles'

export { KOKORO_FILE_NAMES }

export const KOKORO_RATE = 24000

/** Kokoro's phoneme → token id table (from the model's config.json). */
export const KOKORO_VOCAB: Record<string, number> = {";":1,":":2,",":3,".":4,"!":5,"?":6,"—":9,"…":10,"\"":11,"(":12,")":13,"“":14,"”":15," ":16,"̃":17,"ʣ":18,"ʥ":19,"ʦ":20,"ʨ":21,"ᵝ":22,"ꭧ":23,"A":24,"I":25,"O":31,"Q":33,"S":35,"T":36,"W":39,"Y":41,"ᵊ":42,"a":43,"b":44,"c":45,"d":46,"e":47,"f":48,"h":50,"i":51,"j":52,"k":53,"l":54,"m":55,"n":56,"o":57,"p":58,"q":59,"r":60,"s":61,"t":62,"u":63,"v":64,"w":65,"x":66,"y":67,"z":68,"ɑ":69,"ɐ":70,"ɒ":71,"æ":72,"β":75,"ɔ":76,"ɕ":77,"ç":78,"ɖ":80,"ð":81,"ʤ":82,"ə":83,"ɚ":85,"ɛ":86,"ɜ":87,"ɟ":90,"ɡ":92,"ɥ":99,"ɨ":101,"ɪ":102,"ʝ":103,"ɯ":110,"ɰ":111,"ŋ":112,"ɳ":113,"ɲ":114,"ɴ":115,"ø":116,"ɸ":118,"θ":119,"œ":120,"ɹ":123,"ɾ":125,"ɻ":126,"ʁ":128,"ɽ":129,"ʂ":130,"ʃ":131,"ʈ":132,"ʧ":133,"ʊ":135,"ʋ":136,"ʌ":138,"ɣ":139,"ɤ":140,"χ":142,"ʎ":143,"ʒ":147,"ʔ":148,"ˈ":156,"ˌ":157,"ː":158,"ʰ":162,"ʲ":164,"↓":169,"→":171,"↗":172,"↘":173,"ᵻ":177}

/** American English voices of the voice pack (a = American; f / m = female / male). */
export const KOKORO_VOICES: { id: string; label: string }[] = [
  ['af_heart', 'Heart'], ['af_bella', 'Bella'], ['af_nicole', 'Nicole'], ['af_sarah', 'Sarah'], ['af_sky', 'Sky'], ['af_nova', 'Nova'],
  ['af_alloy', 'Alloy'], ['af_aoede', 'Aoede'], ['af_jessica', 'Jessica'], ['af_kore', 'Kore'], ['af_river', 'River'],
  ['am_michael', 'Michael'], ['am_adam', 'Adam'], ['am_echo', 'Echo'], ['am_eric', 'Eric'], ['am_fenrir', 'Fenrir'], ['am_liam', 'Liam'],
  ['am_onyx', 'Onyx'], ['am_puck', 'Puck']
].map(([id, name]) => ({ id, label: `${name} (${id.startsWith('af') ? 'female' : 'male'}, US English)` }))

/** Phoneme string → token ids (unknown symbols dropped). */
export function tokenize(phonemes: string): number[] {
  const out: number[] = []
  for (const ch of phonemes) {
    const id = KOKORO_VOCAB[ch]
    if (id !== undefined) out.push(id)
  }
  return out
}

/** Members of a zip archive (stored or deflated), name → bytes. */
export function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>()
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  if (eocd < 0) throw new Error('The voice file is damaged')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('The voice file is damaged')
    const method = buf.readUInt16LE(p + 10)
    const csize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    const lName = buf.readUInt16LE(local + 26)
    const lExtra = buf.readUInt16LE(local + 28)
    const data = buf.subarray(local + 30 + lName + lExtra, local + 30 + lName + lExtra + csize)
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data))
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** A little-endian float32 .npy array (header parsed for its shape). */
export function readNpyF32(buf: Buffer): { shape: number[]; data: Float32Array } {
  if (buf.readUInt32BE(0) !== 0x934e554d) throw new Error('Not a .npy file')
  const major = buf[6]
  const hlen = major >= 2 ? buf.readUInt32LE(8) : buf.readUInt16LE(8)
  const start = major >= 2 ? 12 : 10
  const header = buf.subarray(start, start + hlen).toString('latin1')
  if (!/'descr':\s*'<f4'/.test(header) || /'fortran_order':\s*True/.test(header)) throw new Error('Unsupported voice data')
  const shape = (/'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean).map(Number)
  const bytes = buf.subarray(start + hlen)
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  return { shape, data: new Float32Array(copy.buffer, 0, Math.floor(bytes.length / 4)) }
}

export interface KokoroFiles {
  model: string
  voices: string
  lexicons: string[]
}


export function kokoroFiles(dir: string): KokoroFiles {
  return { model: join(dir, KOKORO_FILE_NAMES.model), voices: join(dir, KOKORO_FILE_NAMES.voices), lexicons: KOKORO_FILE_NAMES.lexicons.map((f) => join(dir, f)) }
}

/** Most phoneme tokens per model call (the style table has 510 rows). */
const MAX_TOKENS = 500

export interface KokoroEngine {
  /** Speech for `text` with `voice` (KOKORO_VOICES id) at `speed` (0.5..2): 24 kHz mono. */
  speak(text: string, voice: string, speed: number, signal?: AbortSignal, onProgress?: (f: number) => void): Promise<Float32Array>
}

export async function loadKokoro(files: KokoroFiles): Promise<KokoroEngine> {
  const ort = await import('onnxruntime-node')
  const session = await ort.InferenceSession.create(files.model, { executionProviders: ['cpu'], intraOpNumThreads: 2 })
  const pack = readZip(await readFile(files.voices))
  const lex = new Lexicon(await Promise.all(files.lexicons.map(async (f) => JSON.parse(await readFile(f, 'utf8')) as LexiconData)))
  const styles = new Map<string, Float32Array>()
  return {
    async speak(text, voice, speed, signal, onProgress) {
      if (!KOKORO_VOICES.some((v) => v.id === voice)) throw new Error('Unknown voice')
      let style = styles.get(voice)
      if (!style) {
        const npy = pack.get(`${voice}.npy`)
        if (!npy) throw new Error('That voice is missing from the voice pack')
        style = readNpyF32(npy).data
        styles.set(voice, style)
      }
      const pieces = splitForSpeech(text)
      const parts: Float32Array[] = []
      for (let i = 0; i < pieces.length; i++) {
        if (signal?.aborted) throw new Error('Cancelled')
        let ids = tokenize(phonemize(pieces[i], lex))
        if (!ids.length) continue
        if (ids.length > MAX_TOKENS) ids = ids.slice(0, MAX_TOKENS)
        const row = style.subarray(ids.length * 256, ids.length * 256 + 256)
        const tokens = new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0].map((v) => BigInt(v))), [1, ids.length + 2])
        const out = await session.run({ tokens, style: new ort.Tensor('float32', Float32Array.from(row), [1, 256]), speed: new ort.Tensor('float32', Float32Array.from([Math.max(0.5, Math.min(2, speed))]), [1]) })
        parts.push(out[session.outputNames[0]].data as Float32Array)
        onProgress?.((i + 1) / pieces.length)
      }
      if (!parts.length) throw new Error('Nothing to read out')
      const total = parts.reduce((a, p) => a + p.length, 0)
      const audio = new Float32Array(total)
      let o = 0
      for (const p of parts) {
        audio.set(p, o)
        o += p.length
      }
      return audio
    }
  }
}

/** 16-bit PCM WAV of mono float samples. */
export function wavBytes(samples: Float32Array, rate: number): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + samples.length * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2)
  return buf
}
