/**
 * Neural speech enhancement of a decoded PCM cache file (48 kHz stereo s16le,
 * main/media/audioPcm.ts) into another of exactly the same length. Runs in
 * the AI worker; the main process starts it when a clip uses AI noise reduction.
 */
import { open, rename, rm } from 'node:fs/promises'
import { DFN, enhanceStream, type DfnRunner } from '../../core/audio/deepFilter'

const CH = 2
const BPF = CH * 2

export async function enhancePcmFile(input: string, output: string, frames: number, run: DfnRunner, strength: number, onProgress?: (f: number) => void, signal?: AbortSignal): Promise<void> {
  const inFh = await open(input, 'r')
  const tmp = `${output}.${process.pid}.tmp`
  const outFh = await open(tmp, 'w')
  try {
    const size = (await inFh.stat()).size
    const total = Math.min(frames, Math.floor(size / BPF))
    await enhanceStream(
      total,
      async (from, to) => {
        const n = to - from
        const buf = Buffer.alloc(n * BPF)
        await inFh.read(buf, 0, buf.length, from * BPF)
        const ch = [new Float32Array(n), new Float32Array(n)]
        for (let i = 0; i < n; i++) {
          ch[0][i] = buf.readInt16LE(i * BPF) / 32768
          ch[1][i] = buf.readInt16LE(i * BPF + 2) / 32768
        }
        return ch
      },
      async (start, chans) => {
        const n = chans[0].length
        const buf = Buffer.alloc(n * BPF)
        for (let i = 0; i < n; i++)
          for (let c = 0; c < CH; c++) buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(chans[c][i] * 32768))), i * BPF + c * 2)
        await outFh.write(buf, 0, buf.length, start * BPF)
      },
      run,
      strength,
      onProgress,
      signal
    )
    // Same length as the input even if the file had a partial last frame.
    if (total < frames) await outFh.write(Buffer.alloc((frames - total) * BPF), 0, (frames - total) * BPF, total * BPF)
    await outFh.close()
    await rename(tmp, output)
  } catch (e) {
    await outFh.close().catch(() => undefined)
    await rm(tmp, { force: true })
    throw e
  } finally {
    await inFh.close()
  }
}

/** Sample rate the model needs (the PCM cache is already at this rate). */
export const ENHANCE_RATE = DFN.sr
