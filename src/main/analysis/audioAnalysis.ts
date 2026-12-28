/**
 * Offline audio analysis in main: beat detection (beat-sync) and audio-based
 * camera-angle sync (multi-camera). Uses the shared decoded-PCM cache
 * (media/audioPcm.ts) and the pure algorithms in core/audio. Results are
 * cached as small JSON files keyed by the file's identity and algorithm version.
 */
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { BEAT_ANALYSIS_VERSION, detectBeats } from '../../core/audio/beats'
import { findOffset, syncEnvelope } from '../../core/audio/sync'
import type { BeatAnalysis } from '../../core/model/types'
import { ensurePcm, PCM_BYTES_PER_FRAME, PCM_SAMPLE_RATE } from '../media/audioPcm'
import { cacheKey } from '../media/cache'
import { cacheSubdir } from '../services/appPaths'

export const ANALYSIS_RATE = PCM_SAMPLE_RATE / 2

/** Whole-file (or first `maxSec` seconds) mono audio at 24 kHz. */
export async function readMono(src: string, maxSec = Infinity): Promise<Float32Array> {
  const { file, info } = await ensurePcm(src)
  const frames = Math.min(info.frames, Math.floor(maxSec * PCM_SAMPLE_RATE))
  const out = new Float32Array(Math.floor(frames / 2))
  const fh = await open(file, 'r')
  try {
    const block = 1 << 18 // frames per read
    const buf = Buffer.alloc(block * PCM_BYTES_PER_FRAME)
    for (let start = 0; start < frames; start += block) {
      const n = Math.min(block, frames - start)
      const { bytesRead } = await fh.read(buf, 0, n * PCM_BYTES_PER_FRAME, start * PCM_BYTES_PER_FRAME)
      const got = Math.floor(bytesRead / PCM_BYTES_PER_FRAME)
      // Average L+R and pairs of frames (48 kHz -> 24 kHz, simple low-pass).
      for (let i = 0; i + 1 < got; i += 2) {
        const o = (start + i) >> 1
        if (o >= out.length) break
        const b = i * 4
        out[o] = (buf.readInt16LE(b) + buf.readInt16LE(b + 2) + buf.readInt16LE(b + 4) + buf.readInt16LE(b + 6)) / (4 * 32768)
      }
    }
  } finally {
    await fh.close()
  }
  return out
}

async function cachedJson<T>(name: string, src: string, compute: () => Promise<T>): Promise<T> {
  const st = await stat(src)
  const file = join(cacheSubdir('analysis'), `${cacheKey(src, st.size, st.mtimeMs)}.${name}.json`)
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    const v = await compute()
    await writeFile(file, JSON.stringify(v)).catch(() => undefined)
    return v
  }
}

export async function analyzeBeats(src: string): Promise<BeatAnalysis> {
  return cachedJson(`beats-v${BEAT_ANALYSIS_VERSION}`, src, async () => {
    const mono = await readMono(src, 20 * 60)
    const r = detectBeats(mono, ANALYSIS_RATE)
    return {
      bpm: r.bpm,
      beats: r.beats.map((s) => Math.round(s * 1e6)),
      downbeats: r.downbeats,
      strengths: r.strengths,
      clarity: r.clarity,
      version: BEAT_ANALYSIS_VERSION
    }
  })
}

export interface AngleSync {
  /** Seconds: the same moment is at time T in the reference and at T - offsetSec in this file. */
  offsetSec: number
  confidence: number
}

/**
 * Offsets of each file relative to the first one, from their audio.
 * Result[i].offsetSec = (time in file 0) − (time in file i) for the same moment.
 */
export async function syncByAudio(srcs: readonly string[], maxSec = 15 * 60): Promise<AngleSync[]> {
  const envs = await Promise.all(srcs.map(async (s) => syncEnvelope(await readMono(s, maxSec), ANALYSIS_RATE)))
  return envs.map((e, i) => (i === 0 ? { offsetSec: 0, confidence: 10 } : findOffset(envs[0], e, maxSec)))
}
