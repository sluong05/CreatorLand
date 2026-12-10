/** Library card cover images (cached per file version in main; memoized here per session). */
import { useEffect, useState } from 'react'
import type { MediaAsset } from '@core/model/types'
import { api } from '../../platform/api'

const cache = new Map<string, Promise<string>>()
/** Bumped when the disk cache was cleared, so mounted cards ask main again (it regenerates). */
let epoch = 0
const listeners = new Set<() => void>()
export function invalidatePosters(): void {
  cache.clear()
  epoch++
  for (const l of listeners) l()
}

export function usePoster(asset: Pick<MediaAsset, 'path' | 'kind' | 'convertedPath' | 'missing' | 'fileMtimeMs' | 'conversionNote'>): string | null {
  const [url, setUrl] = useState<string | null>(null)
  const [ep, setEp] = useState(epoch)
  useEffect(() => {
    const l = () => setEp(epoch)
    listeners.add(l)
    return () => void listeners.delete(l)
  }, [])
  // A video still waiting for conversion can't be decoded yet; HEIC already has its PNG.
  const blocked = asset.kind === 'audio' || asset.missing || (asset.conversionNote && !asset.convertedPath && asset.kind === 'video')
  const decodePath = asset.convertedPath
  const key = `${asset.path}|${decodePath ?? ''}|${asset.fileMtimeMs}`
  useEffect(() => {
    if (blocked) {
      setUrl(null)
      return
    }
    let alive = true
    let p = cache.get(key)
    if (!p) {
      p = api.media.poster(asset.path, decodePath ? { decodePath } : undefined)
      cache.set(key, p)
      p.catch(() => cache.delete(key))
    }
    p.then((u) => alive && setUrl(u)).catch(() => alive && setUrl(null))
    return () => {
      alive = false
    }
  }, [key, blocked, asset.path, decodePath, ep])
  return url
}
