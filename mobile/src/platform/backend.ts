/**
 * Media access for the phone app, in two interchangeable backends:
 *
 *  - native: the iOS app (Swift plugin, see native.ts)
 *  - web:    a plain browser (development on a computer, and the automated
 *            tests in CI): files come from an <input type=file>, audio is
 *            decoded with Web Audio. Same results, so the UI and export code
 *            are tested without an iPhone.
 */
import type { MediaProbe, PcmInfo, Result } from '@shared/ipc'
import { readMp4VideoIndex } from '@core/media/mp4Index'
import { orientationRotation } from '@core/media/exif'
import { CLNative, isNativeApp, nativeFileUrl } from './native'

export interface MediaBackend {
  readonly kind: 'native' | 'web'
  /** Let the user choose photos/videos; returns their paths (already readable by urlFor). */
  pick(): Promise<string[]>
  urlFor(path: string): string
  probe(path: string): Promise<Result<MediaProbe>>
  pcmInfo(path: string): Promise<Result<PcmInfo>>
  /** Interleaved stereo s16le bytes for frames [start, start + count). */
  pcmRead(path: string, start: number, count: number): Promise<Uint8Array>
}

const SAMPLE_RATE = 48000
const BYTES_PER_FRAME = 4 // 2 channels × s16

function fail(e: unknown): { ok: false; error: string } {
  return { ok: false, error: e instanceof Error ? e.message : String(e) }
}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|aiff?|caf|flac|ogg|opus)$/i

// ---------------------------------------------------------------------------
// iOS
// ---------------------------------------------------------------------------

class NativeBackend implements MediaBackend {
  readonly kind = 'native' as const
  private pcm = new Map<string, Promise<{ pcmPath: string | null; frames: number }>>()

  async pick(): Promise<string[]> {
    const r = await CLNative.pickMedia()
    return r.files.map((f) => f.path)
  }

  urlFor(path: string): string {
    return nativeFileUrl(path)
  }

  async probe(path: string): Promise<Result<MediaProbe>> {
    try {
      const p = await CLNative.probe({ path })
      // Stills: EXIF orientation → 90° steps, as the Mac's probe reports them.
      const rotation = p.orientation ? orientationRotation(p.orientation) || undefined : p.rotation
      return { ok: true, value: { ...p, rotation, path, warnings: [] } }
    } catch (e) {
      return fail(e)
    }
  }

  private decoded(path: string) {
    let p = this.pcm.get(path)
    if (!p) {
      p = CLNative.decodeAudio({ path })
      p.catch(() => this.pcm.delete(path))
      this.pcm.set(path, p)
    }
    return p
  }

  async pcmInfo(path: string): Promise<Result<PcmInfo>> {
    try {
      const d = await this.decoded(path)
      if (!d.pcmPath) return { ok: false, error: 'No audio' }
      return { ok: true, value: { sampleRate: SAMPLE_RATE, channels: 2, frames: d.frames } }
    } catch (e) {
      return fail(e)
    }
  }

  async pcmRead(path: string, start: number, count: number): Promise<Uint8Array> {
    const d = await this.decoded(path)
    if (!d.pcmPath) return new Uint8Array(0)
    const from = Math.max(0, Math.min(start, d.frames))
    const to = Math.max(from, Math.min(start + count, d.frames))
    if (to <= from) return new Uint8Array(0)
    const res = await fetch(nativeFileUrl(d.pcmPath), { headers: { Range: `bytes=${from * BYTES_PER_FRAME}-${to * BYTES_PER_FRAME - 1}` } })
    return new Uint8Array(await res.arrayBuffer())
  }
}

// ---------------------------------------------------------------------------
// Browser (development + tests)
// ---------------------------------------------------------------------------

class WebBackend implements MediaBackend {
  readonly kind = 'web' as const
  private files = new Map<string, File>()
  private urls = new Map<string, string>()
  private pcm = new Map<string, Promise<Uint8Array | null>>()
  private n = 0

  pick(): Promise<string[]> {
    return new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true, accept: 'video/*,image/*,audio/*' })
      input.dataset.testid = 'mobile-file-input'
      input.style.display = 'none'
      document.body.appendChild(input)
      input.addEventListener('change', () => {
        resolve(this.add([...(input.files ?? [])]))
        input.remove()
      })
      input.addEventListener('cancel', () => {
        resolve([])
        input.remove()
      })
      input.click()
    })
  }

  /** Register browser File objects; returns their synthetic paths. */
  add(files: File[]): string[] {
    return files.map((f) => {
      const path = `/web/${++this.n}/${f.name}`
      this.files.set(path, f)
      return path
    })
  }

  urlFor(path: string): string {
    let u = this.urls.get(path)
    if (!u) {
      const f = this.files.get(path)
      if (!f) return ''
      u = URL.createObjectURL(f)
      this.urls.set(path, u)
    }
    return u
  }

  async probe(path: string): Promise<Result<MediaProbe>> {
    const f = this.files.get(path)
    if (!f) return { ok: false, error: 'File not found' }
    const base = { path, fileSize: f.size, fileMtimeMs: f.lastModified, warnings: [] as string[] }
    try {
      if (f.type.startsWith('image/') || IMAGE_EXT.test(f.name)) {
        const bmp = await createImageBitmap(f)
        const r: MediaProbe = { ...base, kind: 'image', duration: 0, width: bmp.width, height: bmp.height, hasVideo: true, hasAudio: false }
        bmp.close()
        return { ok: true, value: r }
      }
      const audio = await this.decode(path)
      const hasAudio = !!audio
      if (f.type.startsWith('audio/') || AUDIO_EXT.test(f.name)) {
        if (!audio) return { ok: false, error: 'Could not decode the audio' }
        return { ok: true, value: { ...base, kind: 'audio', duration: Math.round(((audio.length / BYTES_PER_FRAME) * 1e6) / SAMPLE_RATE), hasVideo: false, hasAudio: true, sampleRate: SAMPLE_RATE, channels: 2 } }
      }
      const meta = await videoMeta(this.urlFor(path))
      const fps = await mp4Fps(f).catch(() => null)
      return {
        ok: true,
        value: { ...base, kind: 'video', duration: Math.round(meta.duration * 1e6), width: meta.width, height: meta.height, fps: fps ?? 30, hasVideo: true, hasAudio, ...(hasAudio ? { sampleRate: SAMPLE_RATE, channels: 2 } : {}) }
      }
    } catch (e) {
      return fail(e)
    }
  }

  private decode(path: string): Promise<Uint8Array | null> {
    let p = this.pcm.get(path)
    if (!p) {
      const f = this.files.get(path)
      p = f ? decodeToS16(f).catch(() => null) : Promise.resolve(null)
      this.pcm.set(path, p)
    }
    return p
  }

  async pcmInfo(path: string): Promise<Result<PcmInfo>> {
    const d = await this.decode(path)
    if (!d) return { ok: false, error: 'No audio' }
    return { ok: true, value: { sampleRate: SAMPLE_RATE, channels: 2, frames: d.length / BYTES_PER_FRAME } }
  }

  async pcmRead(path: string, start: number, count: number): Promise<Uint8Array> {
    const d = await this.decode(path)
    if (!d) return new Uint8Array(0)
    const frames = d.length / BYTES_PER_FRAME
    const from = Math.max(0, Math.min(start, frames))
    const to = Math.max(from, Math.min(start + count, frames))
    return d.slice(from * BYTES_PER_FRAME, to * BYTES_PER_FRAME)
  }
}

function videoMeta(url: string): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    v.onloadedmetadata = () => {
      resolve({ duration: v.duration, width: v.videoWidth, height: v.videoHeight })
      v.removeAttribute('src')
      v.load()
    }
    v.onerror = () => reject(new Error('This video format is not supported'))
    v.src = url
  })
}

/** Frame rate from the MP4 sample table (null for other containers). */
async function mp4Fps(f: File): Promise<number | null> {
  const r = await readMp4VideoIndex(async (o, l) => new Uint8Array(await f.slice(o, o + l).arrayBuffer()), f.size)
  if (!r.ok || r.index.ptsUs.length < 2) return null
  const pts = [...r.index.ptsUs].sort((a, b) => a - b)
  const span = pts[pts.length - 1] - pts[0]
  return span > 0 ? ((pts.length - 1) * 1e6) / span : null
}

/** Decode a file's audio to 48 kHz interleaved stereo s16le, like the desktop PCM cache. */
async function decodeToS16(f: File): Promise<Uint8Array | null> {
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE)
  const buf = await ctx.decodeAudioData(await f.arrayBuffer())
  if (!buf.length) return null
  const out = new Int16Array(buf.length * 2)
  const l = buf.getChannelData(0)
  const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l
  for (let i = 0; i < buf.length; i++) {
    out[i * 2] = Math.max(-32768, Math.min(32767, Math.round(l[i] * 32767)))
    out[i * 2 + 1] = Math.max(-32768, Math.min(32767, Math.round(r[i] * 32767)))
  }
  return new Uint8Array(out.buffer)
}

export const backend: MediaBackend = isNativeApp ? new NativeBackend() : new WebBackend()

/** Browser backend only: register File objects directly (tests). */
export function addWebFiles(files: File[]): string[] {
  return backend instanceof WebBackend ? backend.add(files) : []
}
