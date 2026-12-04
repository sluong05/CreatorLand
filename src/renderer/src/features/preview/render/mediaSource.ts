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
}

const images = new Map<string, ImgEntry>()

/** Loads (once) and returns the decoded image for a URL; `onLoad` fires when it becomes ready. */
export function loadImage(url: string, onLoad?: () => void): ImgEntry {
  let e = images.get(url)
  if (!e) {
    const img = new Image()
    img.decoding = 'async'
    img.crossOrigin = 'anonymous' // keep canvases untainted (export reads pixels back)
    const entry: ImgEntry = { img, ok: false, bitmap: null, ready: Promise.resolve(null) }
    entry.ready = new Promise((resolve) => {
      img.onload = async () => {
        try {
          entry.bitmap = await createImageBitmap(img)
        } catch {
          entry.bitmap = null
        }
        entry.ok = true
        resolve(img)
      }
      img.onerror = () => resolve(null)
    })
    img.src = url
    images.set(url, entry)
    e = entry
  }
  if (onLoad && !e.ok) void e.ready.then((r) => r && onLoad())
  return e
}

export function imageSourceFor(url: string, onLoad?: () => void): { image: ImageBitmap | HTMLImageElement; width: number; height: number } | null {
  const e = loadImage(url, onLoad)
  if (!e.ok) return null
  const image = e.bitmap ?? e.img
  return { image, width: e.bitmap?.width ?? e.img.naturalWidth, height: e.bitmap?.height ?? e.img.naturalHeight }
}
