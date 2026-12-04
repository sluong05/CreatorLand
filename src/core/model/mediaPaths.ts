/**
 * Which file to decode for a media asset. Preview and export must use these
 * helpers instead of reading `asset.path` directly:
 *  - `convertedPath`: full-quality local conversion of a file Chromium cannot
 *    decode (HEIC → PNG, ProRes → H.264, ALAC → FLAC). Used by preview AND export.
 *  - `proxyPath`: low-resolution edit proxy, preview only, when proxies are on.
 *  - `path`: the original (never written to).
 */
import type { MediaAsset } from './types'

export function previewSourcePath(asset: Pick<MediaAsset, 'path' | 'proxyPath' | 'convertedPath'>, opts: { useProxies?: boolean } = {}): string {
  if (opts.useProxies && asset.proxyPath) return asset.proxyPath
  return asset.convertedPath ?? asset.path
}

/**
 * Export reads the original when FFmpeg can decode it (always true for the
 * formats we accept, except HEIC), otherwise the full-quality conversion.
 */
export function exportSourcePath(asset: Pick<MediaAsset, 'path' | 'convertedPath' | 'kind'>): string {
  if (asset.kind === 'image' && asset.convertedPath) return asset.convertedPath
  return asset.path
}
