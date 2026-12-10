/**
 * Renderer-side access to decoded audio (see main/media/audioPcm.ts): file
 * info and fixed-size chunks of planar Float32 samples, with an LRU cache.
 */
import { voiceEffectKey } from '@core/audio/voiceEffects'
import type { PcmInfo, PcmProcessing } from '@shared/ipc'
import { PCM_CHUNK_FRAMES } from '@core/playback/audioPlan'
import { api } from '../../platform/api'

export type PcmChunk = Float32Array<ArrayBuffer>[] // one array per channel

const MAX_CHUNKS = 192 // ~100 MB of float stereo at 64k frames/chunk

/** Stable cache key for a file + processing combination. */
export function pcmKey(path: string, proc?: PcmProcessing | null): string {
  let key = path
  if (proc?.denoise != null) key += `|dn${Math.round(proc.denoise * 100)}`
  if (proc?.enhance != null) key += `|ve${Math.round(proc.enhance * 100)}`
  if (proc?.neural != null) key += `|nn${Math.round(proc.neural * 100)}`
  if (proc?.voice) key += `|vx${voiceEffectKey(proc.voice)}`
  if (proc?.stem) key += `|st${proc.stem === 'vocals' ? 'v' : 'm'}`
  return key
}

export class PcmStore {
  private infos = new Map<string, Promise<PcmInfo | null>>()
  private known = new Map<string, PcmInfo | null>()
  private chunks = new Map<string, Promise<PcmChunk>>()

  /** Decode-once + describe; null if the file has no decodable audio. */
  info(path: string, proc?: PcmProcessing | null): Promise<PcmInfo | null> {
    const key = pcmKey(path, proc)
    let p = this.infos.get(key)
    if (!p) {
      p = api.audio.pcmInfo(path, proc ?? null).then(
        (r) => (r.ok ? r.value : null),
        () => null
      )
      p.then((v) => this.known.set(key, v))
      this.infos.set(key, p)
    }
    return p
  }

  /** Drop cached info and chunks whose key matches (e.g. after the neural model was installed, `|nn`). */
  forget(match: (key: string) => boolean): void {
    for (const k of [...this.infos.keys()]) if (match(k)) this.infos.delete(k)
    for (const k of [...this.known.keys()]) if (match(k)) this.known.delete(k)
    for (const k of [...this.chunks.keys()]) if (match(k.slice(k.indexOf(':') + 1))) this.chunks.delete(k)
  }

  /** Info if already known (undefined = still decoding / not requested). */
  infoNow(path: string, proc?: PcmProcessing | null): PcmInfo | null | undefined {
    return this.known.get(pcmKey(path, proc))
  }

  /** Chunk `index` (frames [index*CHUNK, (index+1)*CHUNK)), possibly shorter at end of file. */
  chunk(path: string, index: number, proc?: PcmProcessing | null): Promise<PcmChunk> {
    const key = `${index}:${pcmKey(path, proc)}`
    let p = this.chunks.get(key)
    if (p) {
      // refresh LRU position
      this.chunks.delete(key)
      this.chunks.set(key, p)
      return p
    }
    p = api.audio.pcmRead(path, index * PCM_CHUNK_FRAMES, PCM_CHUNK_FRAMES, proc ?? null).then((bytes) => deinterleaveS16(bytes, 2))
    p.catch(() => this.chunks.delete(key))
    this.chunks.set(key, p)
    while (this.chunks.size > MAX_CHUNKS) this.chunks.delete(this.chunks.keys().next().value!)
    return p
  }

  /** Frames [start, end) — must lie within one chunk (audio pieces never cross chunks). */
  async range(path: string, start: number, end: number, proc?: PcmProcessing | null): Promise<PcmChunk> {
    const idx = Math.floor(start / PCM_CHUNK_FRAMES)
    const c = await this.chunk(path, idx, proc)
    const off = start - idx * PCM_CHUNK_FRAMES
    const n = Math.max(0, end - start)
    return c.map((ch) => {
      const out = new Float32Array(n) // zero-padded past end of file
      out.set(ch.subarray(off, Math.min(ch.length, off + n)))
      return out
    })
  }
}

/** Frames [start, end) across any number of chunks (zero-padded past the end of the file). */
export async function rangeAcross(store: PcmStore, path: string, start: number, end: number, proc?: PcmProcessing | null): Promise<PcmChunk> {
  const n = Math.max(0, end - start)
  const first = Math.floor(start / PCM_CHUNK_FRAMES)
  const last = Math.floor(Math.max(start, end - 1) / PCM_CHUNK_FRAMES)
  const chunks = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => store.chunk(path, first + i, proc)))
  const channels = Math.max(1, ...chunks.map((c) => c.length))
  return Array.from({ length: channels }, (_, ch) => {
    const out = new Float32Array(n)
    chunks.forEach((c, i) => {
      const data = c[Math.min(ch, c.length - 1)]
      if (!data) return
      const chunkStart = (first + i) * PCM_CHUNK_FRAMES
      const a = Math.max(start, chunkStart)
      const b = Math.min(end, chunkStart + data.length)
      if (b > a) out.set(data.subarray(a - chunkStart, b - chunkStart), a - start)
    })
    return out
  })
}

export function deinterleaveS16(bytes: Uint8Array, channels: number): PcmChunk {
  const frames = Math.floor(bytes.byteLength / (2 * channels))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = Array.from({ length: channels }, () => new Float32Array(frames))
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) out[c][i] = view.getInt16((i * channels + c) * 2, true) / 32768
  }
  return out
}

/** One store per window. */
export const pcmStore = new PcmStore()
