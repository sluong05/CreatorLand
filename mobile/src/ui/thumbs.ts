/**
 * Filmstrip thumbnails for the phone timeline: small JPEG data URLs grabbed from
 * a hidden <video> per media file at whole-second source times (stills use the
 * image itself). One decode at a time per file; components re-render via
 * `useThumbVersion`.
 */
import { useSyncExternalStore } from 'react'
import type { MediaAsset } from '@core/model/types'
import { backend } from '../platform/backend'

const TH = 96 // px, thumbnail height (tiles are drawn at ~48 px, so 2× for retina)
const cache = new Map<string, string>()
const queued = new Set<string>()
const queues = new Map<string, { video: HTMLVideoElement; jobs: number[]; busy: boolean }>()
const listeners = new Set<() => void>()
let version = 0

function bump(): void {
  version++
  for (const l of listeners) l()
}

export function useThumbVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version
  )
}

/** Thumbnail for `media` at source second `sec` (null until decoded; requests it). */
export function thumbAt(media: MediaAsset, sec: number): string | null {
  if (media.kind === 'image') return backend.urlFor(media.path)
  if (media.kind !== 'video') return null
  const s = Math.max(0, Math.min(Math.floor(sec), Math.max(0, Math.floor(media.duration / 1e6 - 0.05))))
  const key = `${media.id}@${s}`
  const hit = cache.get(key)
  if (hit) return hit
  // Nearest neighbour already decoded while this one waits.
  for (let d = 1; d < 30; d++) {
    const n = cache.get(`${media.id}@${s - d}`) ?? cache.get(`${media.id}@${s + d}`)
    if (n) {
      request(media, s, key)
      return n
    }
  }
  request(media, s, key)
  return null
}

function request(media: MediaAsset, s: number, key: string): void {
  if (queued.has(key)) return
  queued.add(key)
  let q = queues.get(media.id)
  if (!q) {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.crossOrigin = 'anonymous'
    video.src = backend.urlFor(media.path)
    q = { video, jobs: [], busy: false }
    queues.set(media.id, q)
  }
  q.jobs.push(s)
  void run(media.id, q)
}

async function run(mediaId: string, q: { video: HTMLVideoElement; jobs: number[]; busy: boolean }): Promise<void> {
  if (q.busy) return
  q.busy = true
  try {
    const v = q.video
    if (v.readyState < 1) await once(v, 'loadedmetadata')
    while (q.jobs.length) {
      const s = q.jobs.shift()!
      const target = Math.min(s + 0.05, Math.max(0, v.duration - 0.05))
      if (Math.abs(v.currentTime - target) > 0.001 || v.readyState < 2) {
        v.currentTime = target
        await once(v, 'seeked')
      }
      const w = Math.max(1, Math.round((TH * v.videoWidth) / Math.max(1, v.videoHeight)))
      const c = Object.assign(document.createElement('canvas'), { width: w, height: TH })
      c.getContext('2d')!.drawImage(v, 0, 0, w, TH)
      cache.set(`${mediaId}@${s}`, c.toDataURL('image/jpeg', 0.7))
      bump()
    }
  } catch {
    // Leave the tile blank; the clip still shows its colour.
  } finally {
    q.busy = false
  }
}

function once(el: HTMLElement, ev: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = () => {
      el.removeEventListener('error', bad)
      resolve()
    }
    const bad = () => {
      el.removeEventListener(ev, ok)
      reject(new Error('decode failed'))
    }
    el.addEventListener(ev, ok, { once: true })
    el.addEventListener('error', bad, { once: true })
  })
}
