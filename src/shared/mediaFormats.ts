/** File formats the app accepts on import. Shared by main (validation) and renderer (UI hints). */
import type { MediaKind } from '../core/model/types'

export const MEDIA_EXTENSIONS: Record<MediaKind, readonly string[]> = {
  // Containers after mkv are converted to MP4 for the preview (mediaSupport.ts), so they play and export.
  video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'm2v', 'ts', 'm2ts', 'mts', '3gp', '3g2', 'mxf', 'flv', 'wmv', 'asf', 'vob', 'ogv'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'heic', 'heif', 'gif', 'bmp'],
  audio: ['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'aif', 'aiff', 'opus', 'wma']
}

export const ALL_MEDIA_EXTENSIONS: readonly string[] = Object.values(MEDIA_EXTENSIONS).flat()

export function extensionOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? ''
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

/** Kind implied by the file extension, or null if unsupported. */
export function mediaKindForPath(path: string): MediaKind | null {
  const ext = extensionOf(path)
  for (const [kind, exts] of Object.entries(MEDIA_EXTENSIONS) as [MediaKind, readonly string[]][]) {
    if (exts.includes(ext)) return kind
  }
  return null
}

/** URL scheme the renderer uses to read imported media (served by main with range support). */
export const MEDIA_SCHEME = 'clmedia'

export function mediaUrl(absPath: string): string {
  return `${MEDIA_SCHEME}://local/${encodeURIComponent(absPath)}`
}

export function pathFromMediaUrl(url: string): string | null {
  const prefix = `${MEDIA_SCHEME}://local/`
  if (!url.startsWith(prefix)) return null
  try {
    return decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0])
  } catch {
    return null
  }
}
