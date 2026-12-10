import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { ensurePcm, normalizeProcessing, readPcm } from '../../src/main/media/audioPcm'
import { hasFilter, spawnFfmpeg } from '../../src/main/services/ffmpeg'
import { VOICE_EFFECTS, normalizeVoiceEffect, pitchFormantStage, voiceChain, voiceEffectKey } from '../../src/core/audio/voiceEffects'

const dir = mkdtempSync(join(tmpdir(), 'cl-voice-'))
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

const file = join(dir, 'voice.wav')
const SECONDS = 2
beforeAll(() => {
  const n = SECONDS * SR
  const s = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / SR
    let v = 0
    for (let h = 1; h * 140 < 3000; h++) v += Math.sin(2 * Math.PI * 140 * h * t) / h
    s[i] = 0.2 * v * (0.4 + 0.6 * Math.abs(Math.sin(Math.PI * 3 * t)))
  }
  writeWav(file, s)
})

async function samples(proc: unknown): Promise<Int16Array> {
  const { info } = await ensurePcm(file, normalizeProcessing(proc))
  const out = new Int16Array(info.frames * 2)
  for (let f = 0; f < info.frames; f += 200000) {
    const b = await readPcm(file, f, Math.min(200000, info.frames - f), normalizeProcessing(proc))
    out.set(new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2), f * 2)
  }
  return out
}

function diffRms(a: Int16Array, b: Int16Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += ((a[i] - b[i]) / 32768) ** 2
  return Math.sqrt(s / a.length)
}

/** Run a filter graph over 0.5 s of noise to check FFmpeg accepts it. */
function runs(graph: string): Promise<number> {
  return new Promise((resolve) => {
    const p = spawnFfmpeg(['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'anoisesrc=d=0.5:a=0.2:r=48000', '-ac', '2', '-af', graph, '-f', 'null', '-'])
    let err = ''
    p.stderr!.on('data', (c: Buffer) => (err += c.toString()))
    p.on('close', (code) => {
      if (code) console.error(graph, err)
      resolve(code ?? 1)
    })
  })
}

describe('voice effects (AU-023 / AU-024)', () => {
  it('normalizes and keys parameters', () => {
    expect(normalizeVoiceEffect({ preset: 'nope' })).toBeNull()
    const v = normalizeVoiceEffect({ preset: 'robot', pitch: 40, timbre: 0.333, intensity: 2 })!
    expect(v).toEqual({ preset: 'robot', pitch: 12, timbre: 0.35, intensity: 1 })
    expect(voiceEffectKey(v)).toBe('robot_p24_t35_i100')
    expect(VOICE_EFFECTS.length).toBeGreaterThanOrEqual(26)
    expect(pitchFormantStage(0, 0, true)).toEqual([])
    expect(pitchFormantStage(4, 0, true)[0]).toMatch(/rubberband=pitch=1\.2599/)
    expect(pitchFormantStage(4, 4, false).join(',')).toMatch(/asetrate/)
  }, 30_000)

  it('every preset renders with and without rubberband, with a wet/dry mix', async () => {
    // The app only uses rubberband when the bundled FFmpeg has it (the Mac build may not).
    const modes = (await hasFilter('rubberband')) ? [false, true] : [false]
    for (const def of VOICE_EFFECTS) {
      for (const rubberband of modes) {
        const g = voiceChain({ preset: def.id, pitch: 1, timbre: 0.5, intensity: 0.6 }, { rubberband })
        expect(await runs(g), `${def.id} rb=${rubberband}`).toBe(0)
      }
    }
  }, 240_000)

  it('bakes into a processed PCM variant of the same length; None reads the original', async () => {
    const orig = await samples(null)
    const robot = await samples({ voice: { preset: 'robot', pitch: 0, timbre: 0, intensity: 1 } })
    const half = await samples({ voice: { preset: 'robot', pitch: 0, timbre: 0, intensity: 0.5 } })
    const chip = await samples({ voice: { preset: 'chipmunk', pitch: 0, timbre: 0, intensity: 1 } })
    expect(robot.length).toBe(orig.length)
    expect(chip.length).toBe(orig.length)
    // Intensity 100 vs 50 is clearly different (AU-024 acceptance), and both differ from the original.
    expect(diffRms(robot, half)).toBeGreaterThan(0.02)
    expect(diffRms(robot, orig)).toBeGreaterThan(0.02)
    expect(diffRms(chip, orig)).toBeGreaterThan(0.02)
    // Removing the effect = reading the unprocessed variant again.
    expect(diffRms(await samples({ voice: null }), orig)).toBe(0)
  }, 120_000)
})
