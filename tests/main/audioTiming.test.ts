/**
 * Decoded audio must sit on the media's own clock (the one the video frames
 * use), or preview and export drift apart the longer a clip plays.
 *
 * Fixtures: a 1 kHz beep at the start of every second, written with real
 * timestamps. One file drops a ~21 ms AAC frame of audio every second (what
 * screen recorders and phones under load produce); one starts its audio
 * 0.5 s after the video. Every beep must land at its source time.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { ensurePcm, readPcm, PCM_SAMPLE_RATE } from '../../src/main/media/audioPcm'
import { waveform } from '../../src/main/media/derived'

const dir = mkdtempSync(join(tmpdir(), 'cl-audiotiming-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')
const ff = () => binaryPaths().ffmpeg!
const SECONDS = 40
const gappy = join(dir, 'gappy.mkv')
const gappyMp4 = join(dir, 'gappy.mp4')
const late = join(dir, 'late.mp4')

const BEEPS = `aevalsrc='if(lt(mod(t\\,1)\\,0.05)\\,0.5*sin(2*PI*1000*t)\\,0)':s=48000:d=${SECONDS}`
const VIDEO = `color=c=black:s=160x90:r=30:d=${SECONDS}`

beforeAll(() => {
  const run = (args: string[]) => execFileSync(ff(), ['-v', 'error', '-y', ...args])
  // Drop the audio frame(s) between 0.5 s and 0.53 s of every second, keeping timestamps (holes).
  const drop = "asetnsamples=n=1024,aselect='not(between(mod(t\\,1)\\,0.5\\,0.53))'"
  for (const out of [gappy, gappyMp4]) {
    run(['-f', 'lavfi', '-i', BEEPS, '-f', 'lavfi', '-i', VIDEO, '-filter_complex', `[0:a]${drop}[a]`, '-map', '1:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', out])
  }
  // Audio starts 0.5 s after the video; the beeps are at whole source seconds from 1 s on.
  run(['-f', 'lavfi', '-i', BEEPS.replace(`d=${SECONDS}`, `d=${SECONDS - 0.5}`), '-f', 'lavfi', '-i', VIDEO, '-filter_complex', "[0:a]atrim=start=0.5,asetpts=PTS-STARTPTS+0.5/TB[a]", '-map', '1:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', late])
}, 120_000)

/** Times (s) where the decoded left channel goes from silence to a beep. */
async function beepOnsets(file: string): Promise<{ onsets: number[]; seconds: number }> {
  const { info } = await ensurePcm(file)
  const onsets: number[] = []
  const BLOCK = 24 // 0.5 ms
  let prev = false
  for (let start = 0; start < info.frames; start += 262144) {
    const bytes = await readPcm(file, start, Math.min(262144, info.frames - start))
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const n = bytes.byteLength / 4
    for (let i = 0; i < n; i += BLOCK) {
      let peak = 0
      for (let j = i; j < Math.min(n, i + BLOCK); j++) peak = Math.max(peak, Math.abs(v.getInt16(j * 4, true)))
      const on = peak > 3000
      if (on && !prev) onsets.push((start + i) / PCM_SAMPLE_RATE)
      prev = on
    }
  }
  return { onsets, seconds: info.frames / PCM_SAMPLE_RATE }
}

/** Offset of each beep from its source second (s). */
const offsets = (onsets: number[]) => onsets.map((o) => o - Math.round(o))
/** How far the offset wanders over the clip: drift (s). */
const drift = (onsets: number[]) => Math.max(...offsets(onsets)) - Math.min(...offsets(onsets))

describe('decoded audio follows timestamps', () => {
  it.each([
    ['MKV', gappy],
    ['MP4', gappyMp4]
  ])('%s with dropped audio frames: no drift after 40 s', async (_name, file) => {
    const { onsets, seconds } = await beepOnsets(file)
    expect(onsets.length).toBe(SECONDS)
    // Without timestamp-faithful decoding every hole pulls the rest of the audio ~21-30 ms
    // earlier: over 1 s ahead by the end. Allow 2 ms of wander (detector resolution).
    expect(drift(onsets)).toBeLessThan(0.002)
    // A constant offset up to one AAC frame is the encoder's priming delay, which MKV
    // doesn't signal (players hear it too); MP4 trims it via its edit list.
    expect(Math.abs(offsets(onsets)[0])).toBeLessThan(0.022)
    expect(Math.abs(seconds - SECONDS)).toBeLessThan(0.05)
  }, 60_000)

  it('audio that starts after the video keeps its offset', async () => {
    const { onsets } = await beepOnsets(late)
    expect(onsets[0]).toBeCloseTo(1, 2)
    expect(drift(onsets)).toBeLessThan(0.002)
  }, 60_000)

  it('waveform peaks line up with the source time too', async () => {
    const w = await waveform(gappy)
    // 100 peaks/s; each 50 ms beep (+ up to 21 ms priming delay) covers peaks k*100+3 .. k*100+4
    // and nothing 0.1 s before or after. Undrifted at the start, the middle and the end.
    for (const k of [5, 20, 39]) {
      expect(w.peaks[k * 100 + 3]).toBeGreaterThan(0.2)
      expect(w.peaks[k * 100 + 4]).toBeGreaterThan(0.2)
      expect(w.peaks[k * 100 - 10]).toBeLessThan(0.05)
      expect(w.peaks[k * 100 + 10]).toBeLessThan(0.05)
    }
  }, 60_000)
})
