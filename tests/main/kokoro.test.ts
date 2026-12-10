/**
 * Kokoro text to speech plumbing (voice pack, tokens, WAV) and, with the real
 * files present locally, a real synthesis check:
 *   CREATORLAND_TEST_KOKORO=<folder with kokoro-v1.0.int8.onnx, voices-v1.0.bin, us_gold.json, us_silver.json>
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KOKORO_RATE, KOKORO_VOCAB, KOKORO_VOICES, kokoroFiles, loadKokoro, readNpyF32, readZip, tokenize, wavBytes } from '../../src/main/ai/kokoro'
import { MODEL_SPECS } from '../../src/main/ai/models'
import { validateSpec } from '../../src/main/ai/validate'
import { AiJobQueue } from '../../src/main/ai/jobs'

const dir = mkdtempSync(join(tmpdir(), 'cl-kokoro-'))

describe('Kokoro plumbing', () => {
  it('reads a zipped .npy voice pack', () => {
    const src = join(dir, 'pack')
    mkdirSync(src)
    const header = "{'descr': '<f4', 'fortran_order': False, 'shape': (2, 1, 3), }"
    const pad = 128 - 10 - header.length - 1
    const h = Buffer.concat([Buffer.from([0x93]), Buffer.from('NUMPY'), Buffer.from([1, 0]), Buffer.alloc(2), Buffer.from(header + ' '.repeat(pad) + '\n')])
    h.writeUInt16LE(118, 8)
    const data = Buffer.from(new Float32Array([1, 2, 3, 4, 5, 6]).buffer)
    writeFileSync(join(src, 'af_test.npy'), Buffer.concat([h, data]))
    execFileSync('zip', ['-q', '-0', join(dir, 'v.bin'), 'af_test.npy'], { cwd: src })
    const z = readZip(readFileSync(join(dir, 'v.bin')))
    const npy = readNpyF32(z.get('af_test.npy')!)
    expect(npy.shape).toEqual([2, 1, 3])
    expect([...npy.data]).toEqual([1, 2, 3, 4, 5, 6])
    expect(() => readZip(Buffer.from('nope'.repeat(10)))).toThrow()
  })

  it('tokenizes phonemes with the model vocabulary and writes WAV', () => {
    expect(tokenize('həlˈO!')).toEqual([50, 83, 54, 156, 31, 5])
    expect(Object.keys(KOKORO_VOCAB).length).toBe(114)
    const wav = wavBytes(new Float32Array([0, 0.5, -1]), 24000)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.readUInt32LE(24)).toBe(24000)
    expect(wav.readInt16LE(46)).toBe(16384)
  })

  it('is an optional, pinned, checksummed GitHub download with licence-clean parts (no eSpeak)', () => {
    const s = MODEL_SPECS.find((m) => m.id === 'kokoro-82m')!
    expect(s.purpose).toBe('tts')
    expect(s.license).toMatch(/Apache-2.0/)
    expect(s.license).not.toMatch(/GPL/)
    for (const f of s.files!) expect(f.url).toMatch(/^https:\/\/(github\.com\/thewh1teagle\/kokoro-onnx\/releases\/download\/model-files-v1\.0\/|raw\.githubusercontent\.com\/hexgrad\/misaki\/[0-9a-f]{40}\/)/)
    expect(KOKORO_VOICES.length).toBeGreaterThanOrEqual(19)
  })

  it('neural voices are validated and run as heavy (worker) jobs; macOS voices stay light', async () => {
    expect(() => validateSpec({ kind: 'tts', text: 'hi', voice: 'kokoro:nobody' })).toThrow('Unknown voice')
    expect(validateSpec({ kind: 'tts', text: 'hi', voice: 'kokoro:af_heart' })).toEqual({ kind: 'tts', text: 'hi', voice: 'kokoro:af_heart' })
    const seen: string[] = []
    const q = new AiJobQueue(() => undefined, async (spec) => {
      seen.push(spec.kind)
      return { kind: 'tts', path: '/x.wav' }
    })
    const j = q.start({ kind: 'tts', text: 'hi', voice: 'kokoro:af_heart' }, 'Speech')
    const done = await q.waitFor(j.id)
    expect(done.state).toBe('done')
    expect(seen).toEqual(['tts'])
  })
})

const real = process.env.CREATORLAND_TEST_KOKORO
describe.skipIf(!real || !existsSync(join(real, 'kokoro-v1.0.int8.onnx')))('real Kokoro (local files)', () => {
  it('speaks a sentence: plausible length, pauses at punctuation, not noise', async () => {
    const k = await loadKokoro(kokoroFiles(real!))
    const t0 = Date.now()
    const a = await k.speak('Hello world. This video was edited on a Mac.', 'af_heart', 1)
    const secs = a.length / KOKORO_RATE
    console.log(`Kokoro: ${secs.toFixed(2)} s of speech in ${Date.now() - t0} ms`)
    expect(secs).toBeGreaterThan(1.5)
    expect(secs).toBeLessThan(6)
    // 20 ms frame energies: mostly voiced, with at least one pause (the full stop).
    const frames: number[] = []
    for (let i = 0; i + 480 <= a.length; i += 480) frames.push(Math.sqrt(a.subarray(i, i + 480).reduce((s, v) => s + v * v, 0) / 480))
    const loud = frames.filter((e) => e > 0.02).length / frames.length
    expect(loud).toBeGreaterThan(0.4)
    expect(frames.some((e, i) => i > 10 && i < frames.length - 10 && e < 0.005)).toBe(true)
    // Faster speech is shorter.
    const fast = await k.speak('Hello world. This video was edited on a Mac.', 'am_michael', 1.5)
    expect(fast.length).toBeLessThan(a.length)
  }, 600_000)
})
