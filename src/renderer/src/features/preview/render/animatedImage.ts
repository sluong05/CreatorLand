/**
 * Animated GIF / WebP decoding with WebCodecs' ImageDecoder (Chromium).
 *
 * `probeAnimation` measures an image at import (frame count + loop length,
 * stored as `MediaAsset.animation`); `animatedFrames` decodes every frame once
 * into ImageBitmaps for the preview and the export's frame renderer, which pick
 * the frame for the layer's `imageTime` (core/composition/resolve.ts). Both use
 * the same timing rule so the loop length in the project matches the frames.
 */
import { frameDelayUs } from '@core/media/animation'

export { frameDelayUs, frameIndexAt } from '@core/media/animation'

/** Most frames decoded per animation (a longer one loops over its first frames). */
export const MAX_ANIMATED_FRAMES = 1000

const MIME: Record<string, string> = { gif: 'image/gif', webp: 'image/webp', png: 'image/png', apng: 'image/apng' }

export function animatedMimeFor(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return ext === 'gif' || ext === 'webp' ? MIME[ext] : null
}

interface ImageDecoderLike {
  tracks: { ready: Promise<void>; selectedTrack: { animated: boolean; frameCount: number } | null }
  completed: Promise<void>
  decode(opts: { frameIndex: number }): Promise<{ image: VideoFrame }>
  close(): void
}
type ImageDecoderCtor = new (init: { data: ArrayBuffer; type: string }) => ImageDecoderLike

function decoderCtor(): ImageDecoderCtor | null {
  return ((globalThis as unknown as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder ?? null) as ImageDecoderCtor | null
}

async function openDecoder(url: string, mime: string): Promise<ImageDecoderLike | null> {
  const Ctor = decoderCtor()
  if (!Ctor) return null
  const res = await fetch(url)
  if (!res.ok) return null
  const dec = new Ctor({ data: await res.arrayBuffer(), type: mime })
  await dec.tracks.ready
  await dec.completed
  return dec
}

/** Frame count and loop length of an animated image, or null for a still (or undecodable) one. */
export async function probeAnimation(url: string, mime: string): Promise<{ frames: number; duration: number } | null> {
  let dec: ImageDecoderLike | null = null
  try {
    dec = await openDecoder(url, mime)
    const track = dec?.tracks.selectedTrack
    if (!dec || !track || !track.animated || track.frameCount < 2) return null
    const frames = Math.min(track.frameCount, MAX_ANIMATED_FRAMES)
    let duration = 0
    for (let i = 0; i < frames; i++) {
      const { image } = await dec.decode({ frameIndex: i })
      duration += frameDelayUs(image.duration)
      image.close()
    }
    return { frames, duration }
  } catch {
    return null
  } finally {
    dec?.close()
  }
}

export interface AnimatedFrames {
  bitmaps: ImageBitmap[]
  /** Start time (µs) of each frame within one loop. */
  starts: number[]
  duration: number
  width: number
  height: number
}

interface Entry {
  ready: Promise<AnimatedFrames | null>
  value: AnimatedFrames | null
  done: boolean
}

const cache = new Map<string, Entry>()
const lastUsed = new Map<string, number>()

/** PF-018: decoded animation frames kept in memory at most (least recently used dropped first). */
export const ANIMATED_CACHE_MAX_BYTES = 384 * 1024 * 1024

function evictAnimated(): void {
  const size = (e: Entry) => (e.value ? e.value.bitmaps.length * e.value.width * e.value.height * 4 : 0)
  let total = 0
  for (const e of cache.values()) total += size(e)
  const now = performance.now()
  const old = [...cache].filter(([u, e]) => e.done && now - (lastUsed.get(u) ?? 0) > 5000).sort((a, b) => (lastUsed.get(a[0]) ?? 0) - (lastUsed.get(b[0]) ?? 0))
  for (const [url, e] of old) {
    if (total <= ANIMATED_CACHE_MAX_BYTES) break
    total -= size(e)
    e.value?.bitmaps.forEach((b) => b.close())
    cache.delete(url)
    lastUsed.delete(url)
  }
}

/** Decodes (once) every frame of an animated image; `onLoad` fires when ready. */
export function animatedFrames(url: string, mime: string, onLoad?: () => void): Entry {
  let e = cache.get(url)
  if (!e) {
    const entry: Entry = { value: null, done: false, ready: Promise.resolve(null) }
    entry.ready = (async () => {
      let dec: ImageDecoderLike | null = null
      try {
        dec = await openDecoder(url, mime)
        const track = dec?.tracks.selectedTrack
        if (!dec || !track) return null
        const n = Math.max(1, Math.min(track.frameCount, MAX_ANIMATED_FRAMES))
        const bitmaps: ImageBitmap[] = []
        const starts: number[] = []
        let t = 0
        for (let i = 0; i < n; i++) {
          const { image } = await dec.decode({ frameIndex: i })
          starts.push(t)
          t += frameDelayUs(image.duration)
          try {
            bitmaps.push(await createImageBitmap(image))
          } finally {
            image.close()
          }
        }
        return { bitmaps, starts, duration: t, width: bitmaps[0].width, height: bitmaps[0].height }
      } catch {
        return null
      } finally {
        dec?.close()
      }
    })().then((v) => {
      entry.value = v
      entry.done = true
      evictAnimated()
      return v
    })
    cache.set(url, entry)
    e = entry
  }
  lastUsed.set(url, performance.now())
  if (onLoad && !e.done) void e.ready.then((v) => v && onLoad())
  return e
}
