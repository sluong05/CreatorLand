import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { ensurePcm, readPcm } from '../../src/main/media/audioPcm'
import { analyzeLoudness, parseLoudnorm, saveRecording } from '../../src/main/media/audioTools'
import { isAllowed } from '../../src/main/media/pathPolicy'
import { probeMedia } from '../../src/main/media/probe'

const dir = mkdtempSync(join(tmpdir(), 'cl-audiotools-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')
const ff = () => binaryPaths().ffmpeg!
const loud = join(dir, 'loud.wav')
const quiet = join(dir, 'quiet.wav')
const noise = join(dir, 'noise.wav')
const rec = join(dir, 'rec.webm')

beforeAll(() => {
  const gen = (src: string, out: string, extra: string[] = []) => execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', src, ...extra, out])
  gen('sine=frequency=1000:sample_rate=48000:duration=4', loud, ['-af', 'volume=0.5'])
  gen('sine=frequency=1000:sample_rate=48000:duration=4', quiet, ['-af', 'volume=0.05'])
  gen('anoisesrc=color=white:amplitude=0.1:sample_rate=48000:duration=4', noise)
  gen('sine=frequency=440:sample_rate=48000:duration=2', rec, ['-c:a', 'libopus'])
}, 60_000)

function rms(bytes: Uint8Array): number {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let s = 0
  const n = bytes.byteLength / 2
  for (let i = 0; i < n; i++) s += (v.getInt16(i * 2, true) / 32768) ** 2
  return Math.sqrt(s / n)
}

describe('loudness analysis', () => {
  it('parses loudnorm output, including silence', () => {
    expect(parseLoudnorm('junk\n{\n "input_i" : "-23.40",\n "input_tp" : "-6.10"\n}\n')).toEqual({ lufs: -23.4, truePeakDb: -6.1 })
    expect(parseLoudnorm('{ "input_i" : "-inf", "input_tp" : "-inf" }').lufs).toBeNull()
  })
  it('measures loudness differences in dB and honours the range', async () => {
    const a = await analyzeLoudness(loud, 0, 4e6)
    const b = await analyzeLoudness(quiet, 0, 4e6)
    expect(a.lufs).not.toBeNull()
    expect(a.lufs! - b.lufs!).toBeCloseTo(20, 0)
    expect(a.truePeakDb).toBeGreaterThan(-25.5)
    expect(a.truePeakDb).toBeLessThan(-23)
    const part = await analyzeLoudness(loud, 1e6, 2e6)
    expect(part.lufs!).toBeCloseTo(a.lufs!, 0)
  }, 30_000)
})

describe('denoise PCM variant', () => {
  it('is cached separately and reduces broadband noise', async () => {
    const raw = await ensurePcm(noise)
    const dn = await ensurePcm(noise, { denoise: 1 })
    expect(dn.file).not.toBe(raw.file)
    expect(Math.abs(dn.info.frames - raw.info.frames)).toBeLessThan(4800)
    const mid = 48000 // skip the noise-profile warm-up
    const r0 = rms(await readPcm(noise, mid, 96000))
    const r1 = rms(await readPcm(noise, mid, 96000, { denoise: 1 }))
    expect(r1).toBeLessThan(r0 * 0.5)
    // A clean tone passes through (speech/music is kept, only the noise floor is removed).
    const t0 = rms(await readPcm(loud, mid, 96000))
    const t1 = rms(await readPcm(loud, mid, 96000, { denoise: 1 }))
    expect(20 * Math.log10(t1 / t0)).toBeGreaterThan(-1.5)
    // Same strength (after rounding) shares the cache file.
    expect((await ensurePcm(noise, { denoise: 0.999 })).file).toBe(dn.file)
  }, 60_000)
})

describe('voice-over recordings', () => {
  it('converts a WebM/Opus recording to WAV in the Recordings folder and allowlists it', async () => {
    const out = await saveRecording(new Uint8Array(readFileSync(rec)), 'audio/webm;codecs=opus')
    expect(out.startsWith(join(dir, 'home', 'Recordings'))).toBe(true)
    expect(out.endsWith('.wav')).toBe(true)
    expect(existsSync(out)).toBe(true)
    expect(isAllowed(out)).toBe(true)
    const pr = await probeMedia(out)
    expect(pr.kind).toBe('audio')
    expect(pr.duration / 1e6).toBeCloseTo(2, 1)
    // No temp files left behind; a second recording gets a distinct name.
    const out2 = await saveRecording(new Uint8Array(readFileSync(rec)), 'audio/webm')
    expect(out2).not.toBe(out)
    expect(readdirSync(join(dir, 'home', 'Recordings')).filter((f) => f.startsWith('.'))).toEqual([])
    await expect(saveRecording(new Uint8Array(0), 'audio/webm')).rejects.toThrow(/empty/)
  }, 30_000)
})
