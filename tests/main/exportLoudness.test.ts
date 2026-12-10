import { mkdtempSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyLoudnessTarget, measureRawLoudness } from '../../src/main/export/loudness'
import { buildEncodeArgs } from '../../src/main/export/ffmpegArgs'
import { defaultExportSettings, normalizeSettings, validateExportSettings, type ExportSettings } from '../../src/shared/export'

const dir = mkdtempSync(join(tmpdir(), 'cl-loud-'))

/** Raw f32le stereo 48 kHz: a decaying-burst "music" signal at `peak` (peaky: crest factor ~10 dB). */
function writeRaw(file: string, seconds: number, peak: number): void {
  const n = seconds * 48000
  const a = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) {
    const t = i / 48000
    const env = Math.exp(-((t % 0.5) * 8))
    const v = peak * env * (0.6 * Math.sin(2 * Math.PI * 220 * t) + 0.4 * Math.sin(2 * Math.PI * 1650 * t))
    a[2 * i] = v
    a[2 * i + 1] = v * 0.9
  }
  writeFileSync(file, Buffer.from(a.buffer))
}

describe('export loudness target (AU-057)', () => {
  for (const [target, peak] of [
    [-14, 0.05],
    [-16, 0.9],
    [-23, 0.5]
  ] as const) {
    it(`brings a mix (peak ${peak}) to ${target} LUFS with true peak <= -1 dBTP`, async () => {
      const f = join(dir, `mix${target}.f32`)
      writeRaw(f, 12, peak)
      const size = statSync(f).size
      const r = await applyLoudnessTarget(f, target)
      expect(statSync(f).size).toBe(size) // sample-exact length
      const m = await measureRawLoudness(f)
      expect(Math.abs(m.lufs! - target)).toBeLessThanOrEqual(0.5)
      expect(m.truePeakDb).toBeLessThanOrEqual(-1)
      expect(r.before).not.toBeNull()
    }, 120_000)
  }
  it('leaves silence alone', async () => {
    const f = join(dir, 'silence.f32')
    writeFileSync(f, Buffer.alloc(48000 * 8))
    expect((await applyLoudnessTarget(f, -14)).before).toBeNull()
  }, 60_000)
})

describe('audio-only formats (EX-010)', () => {
  const caps = { platform: 'linux', arch: 'x64', encoders: ['aac', 'flac', 'libmp3lame'], hardware: [] }
  const base = (format: ExportSettings['format']): ExportSettings => normalizeSettings({ ...defaultExportSettings({ settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000 } }, { start: 0, end: 1e6 }), format, outputPath: `/tmp/x.${format}` })
  it('M4A encodes AAC at the chosen bitrate in an ipod/m4a container', () => {
    const s = { ...base('m4a'), audioBitrateKbps: 192 }
    const p = buildEncodeArgs(s, caps, { audioRawPath: '/tmp/a.f32' }, '/tmp/x.m4a')
    expect(p.audioEncoder).toBe('aac')
    expect(p.args.join(' ')).toMatch(/-c:a aac .*-b:a 192k/)
    expect(p.args).toContain('ipod')
    expect(validateExportSettings(s)).toEqual([])
  })
  it('FLAC is lossless with 16 or 24 bit', () => {
    const s = base('flac')
    expect(s.audioCodec).toBe('flac')
    expect(buildEncodeArgs(s, caps, { audioRawPath: '/tmp/a.f32' }, '/tmp/x.flac').args.join(' ')).toMatch(/-c:a flac .*-sample_fmt s16/)
    expect(buildEncodeArgs({ ...s, bitDepth: 24 }, caps, { audioRawPath: '/tmp/a.f32' }, '/tmp/x.flac').args.join(' ')).toMatch(/-sample_fmt s32 -bits_per_raw_sample 24/)
  })
  it('validates the loudness target', () => {
    expect(validateExportSettings({ ...base('wav'), loudnessTarget: -14 })).toEqual([])
    expect(validateExportSettings({ ...base('wav'), loudnessTarget: 3 })).not.toEqual([])
    expect(normalizeSettings({ ...base('wav'), loudnessTarget: 3 }).loudnessTarget).toBeNull()
  })
})
