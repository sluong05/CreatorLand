/**
 * DeepFilterNet 3 integration: archive unpacking, the PCM-file job, the
 * decoded-audio cache's neural stage + fallback, and (when the real model and
 * a clean speech sample are available locally) the measured SNR gain.
 *
 * Real-model run:  CREATORLAND_TEST_DFN=<DeepFilterNet3_onnx.tar.gz>
 *                  CREATORLAND_TEST_SPEECH=<clean speech, 48 kHz mono f32le>
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { enhanceSignal, type DfnRunner } from '../../src/core/audio/deepFilter'
import { extractTarGz, readTar } from '../../src/main/ai/tarGz'
import { enhancePcmFile } from '../../src/main/ai/enhanceTask'
import { fakeEngines } from '../../src/main/ai/fakeEngines'
import { MODEL_SPECS } from '../../src/main/ai/models'
import { ensurePcm, readPcm, setNeuralEnhancer } from '../../src/main/media/audioPcm'
import { binaryPaths } from '../../src/main/services/ffmpeg'

const dir = mkdtempSync(join(tmpdir(), 'cl-dfn-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')
const ff = () => binaryPaths().ffmpeg!
const noisyWav = join(dir, 'noisy.wav')

beforeAll(() => {
  // 1 s tone in 3 s of quiet noise.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=color=white:amplitude=0.02:sample_rate=48000:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1', '-filter_complex', '[1]adelay=1000,apad[t];[0][t]amix=inputs=2:duration=first:normalize=0', noisyWav])
}, 60_000)

function s16(bytes: Uint8Array): Int16Array {
  return new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

describe('model catalog', () => {
  it('DeepFilterNet 3 is a pinned, checksummed GitHub download unpacked after the check', () => {
    const s = MODEL_SPECS.find((m) => m.id === 'deepfilternet3')!
    expect(s.purpose).toBe('enhance')
    expect(s.license).toMatch(/MIT/)
    expect(s.files![0].url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/Rikorose\/DeepFilterNet\/[0-9a-f]{40}\//)
    expect(s.files![0].extract).toEqual(['enc.onnx', 'erb_dec.onnx', 'df_dec.onnx', 'config.ini'])
  })
})

describe('tar.gz unpacking', () => {
  it('unpacks only the listed members, flattened; reports missing ones', async () => {
    const src = join(dir, 'tarsrc', 'tmp', 'export')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'enc.onnx'), 'ENC')
    writeFileSync(join(src, 'other.txt'), 'x'.repeat(700))
    const tgz = join(dir, 'm.tar.gz')
    execFileSync('tar', ['czf', tgz, '-C', join(dir, 'tarsrc'), 'tmp/export/enc.onnx', 'tmp/export/other.txt'])
    expect([...readTar(require('node:zlib').gunzipSync(readFileSync(tgz))).keys()]).toEqual(['tmp/export/enc.onnx', 'tmp/export/other.txt'])
    const out = join(dir, 'unpacked')
    mkdirSync(out)
    await extractTarGz(tgz, out, ['enc.onnx'])
    expect(readFileSync(join(out, 'enc.onnx'), 'utf8')).toBe('ENC')
    expect(existsSync(join(out, 'other.txt'))).toBe(false)
    await expect(extractTarGz(tgz, out, ['df_dec.onnx'])).rejects.toThrow('missing')
  })
})

describe('enhance job on a PCM cache file', () => {
  it('writes a file of the same length, gated by the stand-in network', async () => {
    const raw = await ensurePcm(noisyWav)
    const out = join(dir, 'enh.s16le')
    const run = await fakeEngines().enhancer()
    let last = 0
    await enhancePcmFile(raw.file, out, raw.info.frames, run, 1, (f) => (last = f))
    expect(last).toBe(1)
    expect(readFileSync(out).length).toBe(readFileSync(raw.file).length)
    const a = s16(readFileSync(raw.file))
    const b = s16(readFileSync(out))
    const rms = (x: Int16Array, from: number, to: number) => Math.sqrt(x.slice(from * 2, to * 2).reduce((s, v) => s + v * v, 0) / ((to - from) * 2))
    // Steady noise after the tone (2.3..2.9 s) is reduced; the tone (1..2 s) is kept.
    expect(rms(b, 110400, 139200)).toBeLessThan(rms(a, 110400, 139200) * 0.5)
    expect(rms(b, 60000, 84000)).toBeGreaterThan(rms(a, 60000, 84000) * 0.8)
  })
})

describe('decoded-audio cache: neural stage', () => {
  it('uses the enhancer when the model is there and falls back to afftdn otherwise', async () => {
    const calls: number[] = []
    let installed = false
    setNeuralEnhancer({
      available: async () => installed,
      async run(input, output, strength, frames) {
        calls.push(strength)
        await enhancePcmFile(input, output, frames, await fakeEngines().enhancer(), strength)
      }
    })
    const fallback = await ensurePcm(noisyWav, { neural: 0.8 })
    expect(calls).toEqual([])
    expect(fallback.file).toMatch(/\.dn80\.s16le$/)
    installed = true
    const neural = await ensurePcm(noisyWav, { neural: 0.8, enhance: 0.5 })
    expect(calls).toEqual([0.8])
    expect(neural.file).toMatch(/\.ve50\.nn80\.s16le$/)
    const raw = await ensurePcm(noisyWav)
    expect(neural.info.frames).toBe(raw.info.frames)
    const bytes = await readPcm(noisyWav, 0, 100, { neural: 0.8, enhance: 0.5 })
    expect(bytes.byteLength).toBe(400)
    // A failing neural pass serves standard noise reduction (and is retried next time).
    setNeuralEnhancer({ available: async () => true, run: async () => Promise.reject(new Error('boom')) })
    const failed = await ensurePcm(noisyWav, { neural: 0.3 })
    expect(failed.file).toMatch(/\.dn30\.s16le$/)
    setNeuralEnhancer(null)
  }, 60_000)
})

const realTgz = process.env.CREATORLAND_TEST_DFN
const realSpeech = process.env.CREATORLAND_TEST_SPEECH
describe.skipIf(!realTgz || !realSpeech || !existsSync(realTgz) || !existsSync(realSpeech))('real DeepFilterNet 3 (local files)', () => {
  function snr(clean: Float32Array, y: Float32Array): number {
    let s = 0
    let n = 0
    for (let i = 0; i < clean.length; i++) {
      s += clean[i] ** 2
      n += (clean[i] - y[i]) ** 2
    }
    return 10 * Math.log10(s / n)
  }
  it('raises the SNR of speech in 5 dB noise and keeps timing', async () => {
    const out = join(dir, 'dfn')
    mkdirSync(out)
    await extractTarGz(realTgz!, out, ['enc.onnx', 'erb_dec.onnx', 'df_dec.onnx'])
    const { loadDeepFilterRunner } = await import('../../src/main/ai/deepFilterEngine')
    const run: DfnRunner = await loadDeepFilterRunner(out)
    const b = readFileSync(realSpeech!)
    const clean = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
    let seed = 1
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
    const results: Record<string, number> = {}
    for (const kind of ['white', 'lowpass']) {
      const nz = new Float32Array(clean.length)
      let lp = 0
      for (let i = 0; i < nz.length; i++) {
        lp = 0.7 * lp + 0.3 * rnd()
        nz[i] = kind === 'white' ? rnd() : lp
      }
      let ps = 0
      let pn = 0
      for (let i = 0; i < clean.length; i++) {
        ps += clean[i] ** 2
        pn += nz[i] ** 2
      }
      const g = Math.sqrt(ps / pn / Math.pow(10, 0.5))
      const noisy = clean.map((v, i) => v + nz[i] * g)
      const t0 = Date.now()
      const y = await enhanceSignal(noisy, run, 1)
      const ms = Date.now() - t0
      results[kind] = snr(clean, y) - snr(clean, noisy)
      // Timing: the best alignment of output to clean speech is within ±3 ms (144 samples).
      let best = -Infinity
      let lag = 0
      for (let l = -300; l <= 300; l += 4) {
        let c = 0
        for (let i = 48000; i < clean.length - 48000; i += 3) c += clean[i] * y[i + l]
        if (c > best) [best, lag] = [c, l]
      }
      expect(Math.abs(lag)).toBeLessThanOrEqual(144)
      console.log(`DeepFilterNet3 ${kind} noise at 5 dB SNR: +${results[kind].toFixed(1)} dB, lag ${lag} samples, ${(clean.length / 48000 / (ms / 1000)).toFixed(1)}x real time`)
    }
    expect(results.white).toBeGreaterThanOrEqual(10)
    expect(results.lowpass).toBeGreaterThanOrEqual(6)
  }, 600_000)
})
