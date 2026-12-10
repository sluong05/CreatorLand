/**
 * Master loudness target on export (AU-057). The worker writes the whole mix
 * (48 kHz stereo float) to a temp file before encoding; with a target set,
 * main measures its integrated loudness (EBU R128, FFmpeg loudnorm), applies
 * the gain that reaches the target and a true-peak ceiling (a limiter run at
 * 4x the sample rate, so inter-sample peaks are caught), and checks the
 * result, correcting once more if limiting took some loudness away.
 */
import { rename, rm, stat } from 'node:fs/promises'
import { parseLoudnorm, runToolStderr, type LoudnessResult } from '../media/audioTools'
import { MIX_SAMPLE_RATE, LOUDNESS_TRUE_PEAK } from '../../shared/export'

const RAW = ['-f', 'f32le', '-ar', String(MIX_SAMPLE_RATE), '-ac', '2']

/** Integrated loudness + true peak of a raw f32le stereo 48 kHz file. */
export async function measureRawLoudness(file: string): Promise<LoudnessResult> {
  return parseLoudnorm(await runToolStderr(['-hide_banner', '-nostdin', ...RAW, '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-']))
}

/** FFmpeg filter: gain (dB), 4x-oversampled limiter at `ceilingDb`, back to 48 kHz, exact length kept. */
export function loudnessFilter(gainDb: number, ceilingDb: number, frames: number): string {
  // A little under the ceiling: the limiter isn't brick-wall at its knee and resampling adds ripple.
  const limit = Math.pow(10, (ceilingDb - 0.4) / 20)
  return [
    `volume=${gainDb.toFixed(3)}dB`,
    `aresample=${MIX_SAMPLE_RATE * 4}`,
    `alimiter=limit=${limit.toFixed(5)}:attack=1:release=60:level=disabled:latency=1`,
    `aresample=${MIX_SAMPLE_RATE}`,
    `apad=whole_len=${frames}`,
    `atrim=end_sample=${frames}`
  ].join(',')
}

async function applyGain(file: string, gainDb: number, frames: number): Promise<void> {
  const tmp = `${file}.${process.pid}.loud.part`
  try {
    await runToolStderr(['-hide_banner', '-nostdin', '-y', '-v', 'error', ...RAW, '-i', file, '-af', loudnessFilter(gainDb, LOUDNESS_TRUE_PEAK, frames), ...RAW, tmp])
    await rename(tmp, file)
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
}

export interface LoudnessApplied {
  /** Loudness before / after (LUFS); null = silence (left as is). */
  before: number | null
  after: number | null
  truePeakDb: number
  gainDb: number
}

/** Bring the raw mix file to `target` LUFS with a -1 dBTP ceiling, in place. */
export async function applyLoudnessTarget(file: string, target: number): Promise<LoudnessApplied> {
  const frames = Math.floor((await stat(file)).size / 8)
  const m = await measureRawLoudness(file)
  if (m.lufs == null || frames === 0) return { before: null, after: null, truePeakDb: m.truePeakDb, gainDb: 0 }
  let gain = target - m.lufs
  await applyGain(file, gain, frames)
  let after = await measureRawLoudness(file)
  // Limiting a very peaky mix lowers its loudness: make up the difference once (the limiter holds the peaks).
  if (after.lufs != null && Math.abs(after.lufs - target) > 0.3) {
    const more = target - after.lufs
    await applyGain(file, more, frames)
    gain += more
    after = await measureRawLoudness(file)
  }
  return { before: m.lufs, after: after.lufs, truePeakDb: after.truePeakDb, gainDb: gain }
}
