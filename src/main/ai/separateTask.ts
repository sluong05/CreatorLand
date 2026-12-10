/**
 * Vocal isolation / vocal removal (AU-020) of a decoded PCM cache file
 * (48 kHz stereo s16le, main/media/audioPcm.ts) into another of exactly the
 * same length. Runs in the AI worker; the main process starts it when a clip
 * uses "Isolate voice" or "Remove vocals". Spleeter works at 44.1 kHz, so the
 * audio is resampled with FFmpeg on the way in and out.
 */
import { open, rename, rm } from 'node:fs/promises'
import { SPLEETER_RATE, separateStream, type Stem, type StemRunner } from '../../core/audio/spleeter'
import { runTool } from '../services/ffmpeg'

const BPF_F32 = 2 * 4

export async function separatePcmFile(input: string, output: string, frames: number, stem: Stem, run: StemRunner, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<void> {
  const tag = `${process.pid}.${Date.now()}`
  const in44 = `${output}.${tag}.in.f32`
  const out44 = `${output}.${tag}.out.f32`
  const tmp = `${output}.${tag}.tmp`
  const long = { timeoutMs: 60 * 60_000 }
  try {
    onProgress?.(0)
    await runTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', input, '-af', `aresample=${SPLEETER_RATE}`, '-f', 'f32le', '-acodec', 'pcm_f32le', in44], long)
    if (signal?.aborted) throw new Error('Cancelled')
    const inFh = await open(in44, 'r')
    const outFh = await open(out44, 'w')
    try {
      const total = Math.floor((await inFh.stat()).size / BPF_F32)
      await separateStream(
        total,
        async (start, count) => {
          const buf = Buffer.alloc(count * BPF_F32)
          const { bytesRead } = await inFh.read(buf, 0, buf.length, start * BPF_F32)
          return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(bytesRead / 4))
        },
        async (inter) => {
          await outFh.write(Buffer.from(inter.buffer, inter.byteOffset, inter.byteLength))
        },
        run,
        stem,
        { onProgress: (f) => onProgress?.(0.03 + 0.92 * f), signal }
      )
    } finally {
      await inFh.close()
      await outFh.close()
    }
    if (signal?.aborted) throw new Error('Cancelled')
    // Back to the cache format, exactly as long as the source (padded or trimmed).
    await runTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'f32le', '-ar', String(SPLEETER_RATE), '-ac', '2', '-i', out44, '-af', `aresample=48000,apad,atrim=end_sample=${frames}`, '-f', 's16le', '-acodec', 'pcm_s16le', tmp], long)
    await rename(tmp, output)
    onProgress?.(1)
  } finally {
    await rm(in44, { force: true })
    await rm(out44, { force: true })
    await rm(tmp, { force: true })
  }
}
