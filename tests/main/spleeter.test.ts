/**
 * AU-020 vocal isolation / removal: the PCM-file job (resample to 44.1 kHz and
 * back, exact length), the decoded-audio cache's stem stage and its fallback,
 * and (opt-in) the real Spleeter model's separation measured on a known mix.
 *
 * Real-model run: CREATORLAND_TEST_SPLEETER=<folder with vocals.onnx, accompaniment.onnx>
 *                 CREATORLAND_TEST_KOKORO=<Kokoro folder> (the voice of the test mix)
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StemRunner } from '../../src/core/audio/spleeter'
import { separatePcmFile } from '../../src/main/ai/separateTask'
import { fakeEngines } from '../../src/main/ai/fakeEngines'
import { MODEL_SPECS } from '../../src/main/ai/models'
import { ensurePcm, setStemSeparator } from '../../src/main/media/audioPcm'
import { binaryPaths } from '../../src/main/services/ffmpeg'

const dir = mkdtempSync(join(tmpdir(), 'cl-stem-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')
const ff = () => binaryPaths().ffmpeg!

/** 48 kHz stereo s16le of 100 Hz (music) + 1 kHz (voice) tones. */
function twoTonePcm(seconds: number): { file: string; frames: number } {
  const frames = Math.round(seconds * 48000)
  const buf = Buffer.alloc(frames * 4)
  for (let i = 0; i < frames; i++) {
    const v = 0.3 * Math.sin((2 * Math.PI * 100 * i) / 48000) + 0.3 * Math.sin((2 * Math.PI * 1000 * i) / 48000)
    const s = Math.round(v * 32767)
    buf.writeInt16LE(s, i * 4)
    buf.writeInt16LE(s, i * 4 + 2)
  }
  const file = join(dir, `tones-${seconds}.s16le`)
  writeFileSync(file, buf)
  return { file, frames }
}

/** Amplitude of a tone in a 48 kHz stereo s16le file (left channel, by correlation). */
function toneLevel(file: string, freq: number): number {
  const b = readFileSync(file)
  const n = b.length / 4
  let c = 0
  let s = 0
  for (let i = 4800; i < n - 4800; i++) {
    const x = b.readInt16LE(i * 4) / 32768
    c += x * Math.cos((2 * Math.PI * freq * i) / 48000)
    s += x * Math.sin((2 * Math.PI * freq * i) / 48000)
  }
  return (2 * Math.hypot(c, s)) / (n - 9600)
}

describe('vocal isolation job', () => {
  it('the catalog entry is a pinned GitHub download with a clear licence', () => {
    const s = MODEL_SPECS.find((m) => m.id === 'spleeter-2stems')!
    expect(s.purpose).toBe('separate')
    expect(s.license).toMatch(/MIT/)
    expect(s.files![0].url).toMatch(/^https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases\/download\//)
    expect(Object.keys(s.files![0].members!)).toEqual(['vocals.onnx', 'accompaniment.onnx'])
  })

  it('keeps the voice band or the rest, at exactly the source length', async () => {
    const run = (await fakeEngines().separator()) as StemRunner
    const { file, frames } = twoTonePcm(3.7)
    const voice = join(dir, 'voice.s16le')
    const music = join(dir, 'music.s16le')
    const fractions: number[] = []
    await separatePcmFile(file, voice, frames, 'vocals', run, (f) => fractions.push(f))
    await separatePcmFile(file, music, frames, 'music', run)
    expect(statSync(voice).size).toBe(frames * 4)
    expect(statSync(music).size).toBe(frames * 4)
    expect(toneLevel(voice, 1000)).toBeGreaterThan(0.25)
    expect(toneLevel(voice, 100)).toBeLessThan(0.01)
    expect(toneLevel(music, 100)).toBeGreaterThan(0.25)
    expect(toneLevel(music, 1000)).toBeLessThan(0.01)
    expect(fractions[fractions.length - 1]).toBe(1)
  }, 120_000)

  it('the decoded-audio cache bakes the stem in, and plays the full mix while the model is missing', async () => {
    const src = join(dir, 'song.wav')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=100:sample_rate=48000:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=2', '-filter_complex', '[0][1]amix=inputs=2:normalize=0,pan=stereo|c0=c0|c1=c0', src])
    let available = false
    const runs: string[] = []
    const run = (await fakeEngines().separator()) as StemRunner
    setStemSeparator({
      available: async () => available,
      async run(input, output, stem, frames) {
        runs.push(stem)
        await separatePcmFile(input, output, frames, stem, run)
      }
    })
    const full = await ensurePcm(src)
    const missing = await ensurePcm(src, { stem: 'music' })
    expect(missing.file).toBe(full.file) // fallback: the full mix
    expect(runs).toEqual([])
    available = true
    const music = await ensurePcm(src, { stem: 'music' })
    expect(music.file).not.toBe(full.file)
    expect(music.file).toMatch(/\.stm\.s16le$/)
    expect(music.info.frames).toBe(full.info.frames)
    expect(toneLevel(music.file, 1000)).toBeLessThan(toneLevel(full.file, 1000) / 20)
    expect(toneLevel(music.file, 100)).toBeGreaterThan(toneLevel(full.file, 100) * 0.8)
    // Cached: asking again doesn't run the model again.
    await ensurePcm(src, { stem: 'music' })
    expect(runs).toEqual(['music'])
    // Combined with standard noise reduction: separation first, then the filter, own cache file.
    const both = await ensurePcm(src, { stem: 'vocals', denoise: 0.3 })
    expect(both.file).toMatch(/\.dn30\.stv\.s16le$/)
    setStemSeparator(null)
  }, 120_000)
})

// --- real model ----------------------------------------------------------------
const real = process.env.CREATORLAND_TEST_SPLEETER
const kokoro = process.env.CREATORLAND_TEST_KOKORO

describe.skipIf(!real || !kokoro)('real Spleeter 2-stems', () => {
  it('removes the voice from a voice + music mix and isolates it', async () => {
    const { loadSpleeter } = await import('../../src/main/ai/engine')
    const { kokoroFiles, loadKokoro, KOKORO_RATE } = await import('../../src/main/ai/kokoro')
    const k = await loadKokoro(kokoroFiles(kokoro!))
    const speech = await k.speak('This is the voice track of the test song. The singer talks over the band for a while, and then the music plays on its own.', 'af_heart', 1)
    // Voice at 48 kHz stereo (linear resample from 24 kHz).
    const sec = 14
    const frames = sec * 48000
    const voice = new Float32Array(frames)
    for (let i = 0; i < frames; i++) {
      const x = (i * KOKORO_RATE) / 48000 - KOKORO_RATE * 1 // starts at 1 s
      const j = Math.floor(x)
      if (j >= 0 && j + 1 < speech.length) voice[i] = 1.4 * (speech[j] + (speech[j + 1] - speech[j]) * (x - j))
    }
    // "Band": bass line, chords with harmonics, hi-hat noise, kick.
    const music = new Float32Array(frames)
    let seed = 1
    const noise = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1
    const chords = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [196, 246.9, 293.7]]
    for (let i = 0; i < frames; i++) {
      const t = i / 48000
      const beat = t % 0.5
      const chord = chords[Math.floor(t / 2) % 4]
      let v = 0
      for (const f of chord) for (let h = 1; h <= 4; h++) v += (0.05 / h) * Math.sin(2 * Math.PI * f * h * t) * Math.exp(-((t % 2) * 0.6))
      v += 0.12 * Math.sin(2 * Math.PI * (chord[0] / 2) * t)
      v += 0.25 * Math.sin(2 * Math.PI * 55 * beat * (1 + 2 * Math.exp(-beat * 30))) * Math.exp(-beat * 12)
      const hh = (t + 0.25) % 0.5
      v += 0.04 * noise() * Math.exp(-hh * 60)
      music[i] = v
    }
    const toFile = (x: Float32Array, name: string) => {
      const b = Buffer.alloc(frames * 4)
      for (let i = 0; i < frames; i++) {
        const s = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767)))
        b.writeInt16LE(s, i * 4)
        b.writeInt16LE(s, i * 4 + 2)
      }
      const f = join(dir, name)
      writeFileSync(f, b)
      return f
    }
    const mixFile = toFile(voice.map((v, i) => v + music[i]), 'mix.s16le')
    const run = await loadSpleeter(real!)
    const read = (f: string) => {
      const b = readFileSync(f)
      const out = new Float32Array(b.length / 4)
      for (let i = 0; i < out.length; i++) out[i] = b.readInt16LE(i * 4) / 32768
      return out
    }
    const energy = (x: Float32Array) => x.reduce((a, v) => a + v * v, 0)
    const db = (a: number, b: number) => 10 * Math.log10(a / b)
    const t0 = Date.now()
    await separatePcmFile(mixFile, join(dir, 'karaoke.s16le'), frames, 'music', run)
    const ms = Date.now() - t0
    await separatePcmFile(mixFile, join(dir, 'acapella.s16le'), frames, 'vocals', run)
    const karaoke = read(join(dir, 'karaoke.s16le'))
    const acapella = read(join(dir, 'acapella.s16le'))
    // Voice left in "Remove vocals" (error against the true music) relative to the voice in the mix.
    const voiceLeft = db(energy(karaoke.map((v, i) => v - music[i])), energy(voice))
    // Music left in "Isolate voice" relative to the music in the mix.
    const musicLeft = db(energy(acapella.map((v, i) => v - voice[i])), energy(music))
    // The part of the output that is the voice itself (projection), i.e. how much quieter the voice got.
    const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, v, i) => s + v * b[i], 0)
    const voiceGain = 20 * Math.log10(Math.abs(dot(karaoke, voice)) / energy(voice))
    const musicGain = 20 * Math.log10(Math.abs(dot(acapella, music)) / energy(music))
    console.log(`[spleeter] ${sec} s stereo separated in ${ms} ms (${(sec * 1000 / ms).toFixed(1)}x real time); remove vocals: voice ${voiceGain.toFixed(1)} dB, all residual ${voiceLeft.toFixed(1)} dB; isolate voice: music ${musicGain.toFixed(1)} dB, all residual ${musicLeft.toFixed(1)} dB`)
    // AU-020 acceptance: removing vocals lowers the voice by at least 15 dB.
    expect(voiceGain).toBeLessThan(-15)
    expect(voiceLeft).toBeLessThan(-12)
    expect(musicGain).toBeLessThan(-15)
    expect(musicLeft).toBeLessThan(-12)
  }, 600_000)
})
