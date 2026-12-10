/**
 * Timeline clip visuals: video thumbnails and audio waveforms.
 *
 * Generation and disk caching belong to the media module (main process,
 * `media:thumbnails` / `media:waveform`, cached by path+mtime+size). This file
 * only consumes them, keeps an in-memory cache per file, and degrades to a
 * plain clip when generation fails or is still running (clips stay fully editable).
 */
import { useEffect, useState } from 'react'
import { api } from '../../platform/api'

export interface ThumbStrip {
  /** Seconds of source between consecutive thumbnails (may exceed the requested interval for long files). */
  intervalSec: number
  /** urls[i] shows source time i * intervalSec. */
  urls: string[]
}

export interface Waveform {
  peaksPerSecond: number
  /** Max absolute amplitude per bucket, 0..1, mono mix. */
  peaks: ArrayLike<number>
}

export const THUMB_HEIGHT = 96 // px of the generated image (drawn smaller, crisp on Retina)
const THUMB_INTERVAL_SEC = 1

type Entry<T> = { value?: T; failed?: boolean; promise?: Promise<void>; listeners: Set<() => void> }
const thumbCache = new Map<string, Entry<ThumbStrip>>()
const waveCache = new Map<string, Entry<Waveform>>()

/** Bumped when the disk cache was cleared: mounted clips ask again (main regenerates). */
let epoch = 0
const epochListeners = new Set<() => void>()

function useCached<T>(cache: Map<string, Entry<T>>, key: string | null, load: (key: string) => Promise<T>): T | null {
  const [, force] = useState(0)
  const [ep, setEp] = useState(epoch)
  useEffect(() => {
    const l = () => setEp(epoch)
    epochListeners.add(l)
    return () => void epochListeners.delete(l)
  }, [])
  useEffect(() => {
    if (!key) return
    let e = cache.get(key)
    if (!e) {
      const entry: Entry<T> = { listeners: new Set() }
      entry.promise = load(key)
        .then((v) => void (entry.value = v))
        .catch(() => void (entry.failed = true))
        .finally(() => entry.listeners.forEach((l) => l()))
      cache.set(key, entry)
      e = entry
    }
    if (e.value !== undefined || e.failed) return
    const l = () => force((n) => n + 1)
    e.listeners.add(l)
    return () => void e!.listeners.delete(l)
  }, [cache, key, load, ep])
  return key ? cache.get(key)?.value ?? null : null
}

/** What to ask the media module for: the original path, decoding a local conversion when there is one. */
export interface VisualSource {
  path: string
  convertedPath?: string
}

const keyOf = (src: VisualSource | null) => (src ? `${src.path}\n${src.convertedPath ?? ''}` : null)
const sourceOf = (key: string): VisualSource => {
  const [path, convertedPath] = key.split('\n')
  return { path, convertedPath: convertedPath || undefined }
}
const loadThumbs = (key: string) => {
  const s = sourceOf(key)
  return api.media.thumbnails(s.path, { intervalSec: THUMB_INTERVAL_SEC, height: THUMB_HEIGHT, decodePath: s.convertedPath })
}
const loadWave = (key: string) => {
  const s = sourceOf(key)
  return api.media.waveform(s.path, s.convertedPath ? { decodePath: s.convertedPath } : undefined)
}

export function useThumbnails(src: VisualSource | null): ThumbStrip | null {
  return useCached(thumbCache, keyOf(src), loadThumbs)
}

export function useWaveform(src: VisualSource | null): Waveform | null {
  return useCached(waveCache, keyOf(src), loadWave)
}

/** Forget cached visuals for a file (e.g. after relinking). */
export function invalidateClipVisuals(path: string): void {
  for (const cache of [thumbCache, waveCache] as Map<string, unknown>[]) for (const k of cache.keys()) if (k.startsWith(`${path}\n`)) cache.delete(k)
}

/** Forget every cached thumbnail strip and/or waveform (Settings > Storage cleared them on disk). */
export function invalidateAllClipVisuals(which: { thumbs?: boolean; waves?: boolean }): void {
  if (which.thumbs) thumbCache.clear()
  if (which.waves) waveCache.clear()
  epoch++
  for (const l of epochListeners) l()
}

/**
 * Peak envelope for `columns` pixel columns covering source seconds
 * [srcStart, srcEnd] (srcEnd < srcStart for reversed clips). Pure, for tests.
 */
export function peaksForSpan(w: Waveform, srcStart: number, srcEnd: number, columns: number): Float32Array {
  const out = new Float32Array(Math.max(0, columns))
  const n = w.peaks.length
  if (!n || columns <= 0) return out
  const step = (srcEnd - srcStart) / columns
  for (let x = 0; x < columns; x++) {
    const a = (srcStart + step * x) * w.peaksPerSecond
    const b = (srcStart + step * (x + 1)) * w.peaksPerSecond
    let lo = Math.floor(Math.min(a, b))
    let hi = Math.ceil(Math.max(a, b))
    if (hi <= lo) hi = lo + 1
    lo = Math.max(0, lo)
    hi = Math.min(n, hi)
    let m = 0
    for (let i = lo; i < hi; i++) if (w.peaks[i] > m) m = w.peaks[i]
    out[x] = m
  }
  return out
}

/** Waveform drawing height (0..1) for a linear peak: a 48 dB scale, so quiet audio stays visible like in other editors. */
export function displayLevel(peak: number): number {
  if (!(peak > 0)) return 0
  return Math.min(1, Math.max(0, (20 * Math.log10(peak) + 48) / 48))
}
