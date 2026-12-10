/**
 * Which file to decode for a media asset, and still-image loading.
 *
 * Preview may use a low-res proxy (when enabled and available) and always
 * prefers a full-quality local conversion (e.g. HEIC -> PNG, ProRes -> H.264)
 * over the original, because Chromium can't decode some originals.
 */
import { exportSourcePath, previewSourcePath } from '@core/model/mediaPaths'
import type { MediaAsset } from '@core/model/types'
import { api } from '../../../platform/api'

/** Path the preview should decode (proxy when enabled, else conversion, else original). */
export function previewPath(asset: MediaAsset, useProxies: boolean): string {
  return previewSourcePath(asset, { useProxies })
}

/**
 * Path the exporter's FRAME renderer decodes: never a proxy, and the full-quality
 * conversion when there is one, because frames are decoded by Chromium (which
 * can't read e.g. ProRes) so they match the preview pixel for pixel.
 */
export function exportPath(asset: MediaAsset): string {
  return previewSourcePath(asset, { useProxies: false })
}

/** Path FFmpeg reads for export AUDIO (FFmpeg decodes every accepted original). */
export function exportAudioPath(asset: MediaAsset): string {
  return exportSourcePath(asset)
}

export function mediaUrlFor(path: string): string {
  return api.media.urlFor(path)
}

// ---------------------------------------------------------------------------
// Still images
// ---------------------------------------------------------------------------

interface ImgEntry {
  img: HTMLImageElement
  ready: Promise<HTMLImageElement | null>
  ok: boolean
  /** Decoded bitmap: avoids re-decoding on every draw/upload. */
  bitmap: ImageBitmap | null
  /** performance.now() of the last use (LRU eviction). */
  lastUsed: number
  /** Decoded size (bitmap + element), bytes. */
  bytes: number
}

const images = new Map<string, ImgEntry>()

/**
 * PF-018: decoded stills are kept up to this many bytes (a long session with
 * many photos would otherwise hold every one at full resolution). Images used
 * in the last few seconds are never dropped; dropped ones load again on use.
 */
export const IMAGE_CACHE_MAX_BYTES = 512 * 1024 * 1024
const IMAGE_KEEP_MS = 5000

function evictImages(): void {
  let total = 0
  for (const e of images.values()) total += e.bytes
  if (total <= IMAGE_CACHE_MAX_BYTES) return
  const now = performance.now()
  const old = [...images].filter(([, e]) => e.ok && now - e.lastUsed > IMAGE_KEEP_MS).sort((a, b) => a[1].lastUsed - b[1].lastUsed)
  for (const [url, e] of old) {
    if (total <= IMAGE_CACHE_MAX_BYTES) break
    e.bitmap?.close()
    e.bitmap = null
    e.img.src = ''
    images.delete(url)
    total -= e.bytes
  }
}

/** Decoded still images held in memory (tests / diagnostics). */
export function imageCacheStats(): { images: number; bytes: number } {
  let bytes = 0
  for (const e of images.values()) bytes += e.bytes
  return { images: images.size, bytes }
}

/** Loads (once) and returns the decoded image for a URL; `onLoad` fires when it becomes ready. */
export function loadImage(url: string, onLoad?: () => void): ImgEntry {
  let e = images.get(url)
  if (!e) {
    const img = new Image()
    img.decoding = 'async'
    img.crossOrigin = 'anonymous' // keep canvases untainted (export reads pixels back)
    const entry: ImgEntry = { img, ok: false, bitmap: null, ready: Promise.resolve(null), lastUsed: performance.now(), bytes: 0 }
    entry.ready = new Promise((resolve) => {
      img.onload = async () => {
        try {
          entry.bitmap = await createImageBitmap(img)
        } catch {
          entry.bitmap = null
        }
        entry.ok = true
        entry.bytes = img.naturalWidth * img.naturalHeight * 4 * (entry.bitmap ? 2 : 1)
        resolve(img)
        evictImages()
      }
      img.onerror = () => resolve(null)
    })
    img.src = url
    images.set(url, entry)
    e = entry
  }
  e.lastUsed = performance.now()
  if (onLoad && !e.ok) void e.ready.then((r) => r && onLoad())
  return e
}

export function imageSourceFor(url: string, onLoad?: () => void): { image: ImageBitmap | HTMLImageElement; width: number; height: number } | null {
  const e = loadImage(url, onLoad)
  if (!e.ok) return null
  const image = e.bitmap ?? e.img
  return { image, width: e.bitmap?.width ?? e.img.naturalWidth, height: e.bitmap?.height ?? e.img.naturalHeight }
}
