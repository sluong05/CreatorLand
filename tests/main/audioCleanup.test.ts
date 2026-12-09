import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ensurePcm, readPcm, voiceEnhanceFilter } from '../../src/main/media/audioPcm'
import { analyzeLoudness, detectSpeech } from '../../src/main/media/audioTools'

const dir = mkdtempSync(join(tmpdir(), 'cl-cleanup-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')
const SR = 48000

function writeWav(file: string, samples: Float32Array): void {
  const buf = Buffer.alloc(44 + samples.length * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + samples.length * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(SR, 24)
  buf.writeUInt32LE(SR * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  writeFileSync(file, buf)
}

/** Deterministic noise. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
}

/** Voice-like: 150 Hz harmonics up to 3 kHz, syllables at 4 Hz (short dips). */
function voice(t: number): number {
  let v = 0
  for (let h = 1; h * 150 < 3000; h++) v += Math.sin(2 * Math.PI * 150 * h * t) / h
  const syl = 0.35 + 0.65 * Math.abs(Math.sin(Math.PI * 4 * t))
  return 0.25 * v * syl
}

const SPEECH = [
  [1.0, 2.5],
  [4.0, 5.0]
] as const
const speechFile = join(dir, 'speech.wav')
const rumbleFile = join(dir, 'rumble.wav')
const loudFile = join(dir, 'loud.wav')

beforeAll(() => {
  const n = 7 * SR
  const s = new Float32Array(n)
  const r = rng(1)
  for (let i = 0; i < n; i++) {
    const t = i / SR
    s[i] = 0.01 * r() + (SPEECH.some(([a, b]) => t >= a && t < b) ? voice(t) : 0)
  }
  writeWav(speechFile, s)
  const m = new Float32Array(3 * SR)
  for (let i = 0; i < m.length; i++) {
    const t = i / SR
    m[i] = 0.2 * Math.sin(2 * Math.PI * 40 * t) + 0.05 * Math.sin(2 * Math.PI * 250 * t) + 0.05 * Math.sin(2 * Math.PI * 3000 * t)
  }
  writeWav(rumbleFile, m)
  const l = new Float32Array(2 * SR)
  let lp = 0
  for (let i = 0; i < l.length; i++) lp = Math.max(lp, Math.abs(voice(i / SR)))
  for (let i = 0; i < l.length; i++) l[i] = (0.98 * voice(i / SR)) / lp
  writeWav(loudFile, l)
}, 30_000)

function toneLevel(bytes: Uint8Array, f: number, from: number, len: number): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let re = 0
  let im = 0
  for (let i = from; i < from + len; i++) {
    const x = v.getInt16(i * 4, true) / 32768
    re += x * Math.cos((2 * Math.PI * f * i) / SR)
    im += x * Math.sin((2 * Math.PI * f * i) / SR)
  }
  return (2 * Math.hypot(re, im)) / len
}

function peak(bytes: Uint8Array): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let p = 0
  for (let i = 0; i < bytes.byteLength / 2; i++) p = Math.max(p, Math.abs(v.getInt16(i * 2, true)))
  return p / 32768
}

describe('speech detection', () => {
  it('finds the spoken parts of a file (and not the room tone)', async () => {
    const r = await detectSpeech(speechFile)
    expect(r.length).toBe(4)
    expect(r[0] / 1e6).toBeGreaterThan(0.8)
    expect(r[0] / 1e6).toBeLessThan(1.0)
    expect(r[1] / 1e6).toBeGreaterThan(2.5)
    expect(r[1] / 1e6).toBeLessThan(2.75)
    expect(r[2] / 1e6).toBeGreaterThan(3.8)
    expect(r[2] / 1e6).toBeLessThan(4.0)
    expect(r[3] / 1e6).toBeGreaterThan(5.0)
    expect(r[3] / 1e6).toBeLessThan(5.25)
  }, 30_000)
})

describe('voice enhance PCM variant', () => {
  it('builds a zero-latency filter chain', () => {
    const f = voiceEnhanceFilter(0.6)
    expect(f).toContain('highpass=f=80')
    expect(f).toContain('acompressor=')
    expect(f).not.toMatch(/alimiter|loudnorm|afftdn/)
  })

  it('is cached separately, keeps the exact length and timing, cuts rumble and lifts presence', async () => {
    const raw = await ensurePcm(rumbleFile)
    const ve = await ensurePcm(rumbleFile, { enhance: 1 })
    expect(ve.file).not.toBe(raw.file)
    expect(ve.info.frames).toBe(raw.info.frames)
    const a = await readPcm(rumbleFile, 0, raw.info.frames)
    const b = await readPcm(rumbleFile, 0, raw.info.frames, { enhance: 1 })
    const at = SR, len = SR
    const rumbleDrop = toneLevel(b, 40, at, len) / toneLevel(a, 40, at, len)
    const presence = toneLevel(b, 3000, at, len) / toneLevel(b, 250, at, len)
    const before = toneLevel(a, 3000, at, len) / toneLevel(a, 250, at, len)
    expect(rumbleDrop).toBeLessThan(0.5)
    expect(presence / before).toBeGreaterThan(2)
  }, 30_000)

  it('keeps speech onsets where they were (no delay, denoise included)', async () => {
    const raw = await ensurePcm(speechFile)
    const both = await ensurePcm(speechFile, { denoise: 0.5, enhance: 0.6 })
    expect(both.info.frames).toBe(raw.info.frames)
    const env = (bytes: Uint8Array) => {
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      // First 1 ms block after 0.9 s that crosses 30% of the block peak level.
      const blocks: number[] = []
      for (let i = 0; i < bytes.byteLength / 4; i += 48) {
        let m = 0
        for (let j = i; j < i + 48 && j < bytes.byteLength / 4; j++) m = Math.max(m, Math.abs(v.getInt16(j * 4, true)))
        blocks.push(m)
      }
      const top = Math.max(...blocks)
      return blocks.findIndex((m, k) => k > 900 && m > top * 0.3)
    }
    const a = await readPcm(speechFile, 0, raw.info.frames)
    for (const proc of [{ denoise: 0.5 }, { denoise: 0.5, enhance: 0.6 }]) {
      expect((await ensurePcm(speechFile, proc)).info.frames).toBe(raw.info.frames)
      const b = await readPcm(speechFile, 0, raw.info.frames, proc)
      expect(Math.abs(env(a) - env(b))).toBeLessThanOrEqual(3) // ms
    }
  }, 30_000)

  it('never clips full-scale speech', async () => {
    const info = (await ensurePcm(loudFile, { enhance: 1 })).info
    const b = await readPcm(loudFile, 0, info.frames, { enhance: 1 })
    expect(peak(b)).toBeLessThan(0.99)
  }, 30_000)

  it('loudness analysis hears the enhanced audio', async () => {
    const plain = await analyzeLoudness(speechFile, 0, 7e6)
    const enh = await analyzeLoudness(speechFile, 0, 7e6, { enhance: 1 })
    expect(plain.lufs).not.toBeNull()
    expect(Math.abs(enh.lufs! - plain.lufs!)).toBeGreaterThan(0.5)
  }, 30_000)
})
