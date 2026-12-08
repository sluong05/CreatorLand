/**
 * Live card thumbnails: effect / filter / transition cards are rendered from
 * the user's own footage (the target clip's frame at the playhead, through the
 * same CPU look code the renderer uses) instead of a cartoon sample scene.
 *
 * One small "source" frame is rendered with FrameRenderer.renderExact whenever
 * the playhead (paused), selection or project settles; card thumbnails are then
 * computed from it in small idle batches so the panel never stalls. With an
 * empty timeline the built-in sample scene is used.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { produce } from 'immer'
import { cutNear } from '@core/effects/operations'
import { clipEnd } from '@core/model/queries'
import type { Micros } from '@core/model/time'
import type { Id, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { FrameRenderer } from '../preview/render/frameRenderer'
import { playback } from '../preview/playback'
import { targetClipIds } from './hoverPreview'

export const TW = 128
export const TH = 72

export interface ThumbSource {
  /** Bumps whenever the pixels change; part of every derived cache key. */
  version: number
  /** TW x TH frame of the target clip, effects and filter stripped. */
  image: ImageData
  /** True when it came from the user's timeline (not the sample scene). */
  fromClip: boolean
}

export interface TransitionFrames {
  version: number
  /** Outgoing / incoming frames at the cut near the playhead (TW x TH canvases). */
  a: HTMLCanvasElement
  b: HTMLCanvasElement
}

let source: ThumbSource | null = null
let frames: TransitionFrames | null = null
let version = 0
const listeners = new Set<() => void>()
let users = 0
let timer: ReturnType<typeof setTimeout> | null = null
let running = false
let rerun = false
let unsubStore: (() => void) | null = null
let thumbRenderer: FrameRenderer | null = null

function disposeRenderer() {
  thumbRenderer?.dispose()
  thumbRenderer = null
}

function emit() {
  for (const fn of listeners) fn()
}

// ---- sample scene (empty timeline fallback) -------------------------------

let sample: ImageData | null = null
export function sampleScene(): ImageData {
  if (sample) return sample
  const c = document.createElement('canvas')
  c.width = TW
  c.height = TH
  const g = c.getContext('2d', { willReadFrequently: true })!
  const sky = g.createLinearGradient(0, 0, 0, TH)
  sky.addColorStop(0, '#3a7bd5')
  sky.addColorStop(0.6, '#f6b26b')
  sky.addColorStop(1, '#e06666')
  g.fillStyle = sky
  g.fillRect(0, 0, TW, TH)
  g.fillStyle = '#ffe599'
  g.beginPath()
  g.arc(88, 34, 12, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#38761d'
  g.beginPath()
  g.moveTo(0, 56)
  g.quadraticCurveTo(30, 38, 64, 54)
  g.quadraticCurveTo(96, 66, 128, 48)
  g.lineTo(128, 72)
  g.lineTo(0, 72)
  g.fill()
  g.fillStyle = '#274e13'
  g.fillRect(20, 40, 5, 20)
  g.beginPath()
  g.arc(22, 38, 9, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#ffffff'
  g.fillRect(52, 44, 10, 14)
  g.fillStyle = '#cc0000'
  g.beginPath()
  g.moveTo(50, 44)
  g.lineTo(57, 37)
  g.lineTo(64, 44)
  g.fill()
  sample = g.getImageData(0, 0, TW, TH)
  return sample
}

// ---- rendering ---------------------------------------------------------------

/** Render `project` at `t` and center-crop it into a TW x TH canvas. */
async function renderSmall(renderer: FrameRenderer, project: Project, t: Micros): Promise<HTMLCanvasElement> {
  const { width: W, height: H } = project.settings
  const s = Math.max(TW / W, TH / H)
  const full = document.createElement('canvas')
  full.width = Math.max(1, Math.round(W * s))
  full.height = Math.max(1, Math.round(H * s))
  await renderer.renderExact(full.getContext('2d')!, project, t, s)
  const out = document.createElement('canvas')
  out.width = TW
  out.height = TH
  const g = out.getContext('2d', { willReadFrequently: true })!
  g.drawImage(full, Math.round((TW - full.width) / 2), Math.round((TH - full.height) / 2))
  return out
}

/** The time to sample a clip at: the playhead if it is inside the clip, else just after its start. */
function sampleTime(p: Project, ids: Id[], playhead: Micros): Micros {
  const c = p.clips[ids[0]]
  if (!c || (c.start <= playhead && playhead < clipEnd(c))) return playhead
  return c.start + Math.min(Math.floor(c.duration / 3), 500_000)
}

async function refresh(): Promise<void> {
  if (running) {
    rerun = true
    return
  }
  running = true
  // Kept while a library tab is open so video elements are reused between refreshes.
  const renderer = (thumbRenderer ??= new FrameRenderer({ purpose: 'export' }))
  try {
    const st = editorStore.getState()
    const ids = targetClipIds()
    if (!ids.length) {
      source = { version: ++version, image: sampleScene(), fromClip: false }
    } else {
      // The clip as it is without its own looks, so cards show only their own effect.
      const bare = produce(st.project, (d) => {
        for (const id of ids) {
          const c = d.clips[id]
          if (c && c.type !== 'audio') {
            c.visual.effects = []
            c.visual.filter = null
          }
        }
      })
      const canvas = await renderSmall(renderer, bare, sampleTime(bare, ids, st.playhead))
      source = { version: ++version, image: canvas.getContext('2d')!.getImageData(0, 0, TW, TH), fromClip: true }
    }
    // Transition cards: the real frames either side of the cut near the playhead.
    const sel = st.selection.clipIds.find((id) => st.project.clips[id] && st.project.clips[id].type !== 'audio') ?? null
    const cut = cutNear(st.project, st.playhead, sel)
    if (cut) {
      const clean = produce(st.project, (d) => {
        for (const [id, tr] of Object.entries(d.transitions)) if (tr.fromClipId === cut.fromClipId || tr.toClipId === cut.toClipId) delete d.transitions[id]
      })
      const fd = Math.round(1e6 / (st.project.settings.fps || 30))
      const a = await renderSmall(renderer, clean, Math.max(0, cut.time - fd))
      const b = await renderSmall(renderer, clean, cut.time + fd)
      frames = { version, a, b }
    } else frames = null
  } catch {
    source ??= { version: ++version, image: sampleScene(), fromClip: false }
  } finally {
    running = false
    if (users === 0) disposeRenderer()
  }
  emit()
  if (rerun) {
    rerun = false
    void refresh()
  }
}

function schedule(delay = 250) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    if (playback.playing) {
      schedule(600)
      return
    }
    void refresh()
  }, delay)
}

/** Keep the live source up to date while any library tab that shows it is mounted. */
export function useLiveThumbSource(): ThumbSource | null {
  useEffect(() => {
    if (users++ === 0) {
      unsubStore = editorStore.subscribe((s, p) => {
        if (s.project !== p.project || s.playhead !== p.playhead || s.selection !== p.selection) schedule()
      })
      schedule(0)
    }
    return () => {
      if (--users === 0) {
        unsubStore?.()
        unsubStore = null
        if (timer) clearTimeout(timer)
        timer = null
        if (!running) disposeRenderer()
      }
    }
  }, [])
  return useSyncExternalStore(subscribe, () => source)
}

export function useTransitionFrames(): TransitionFrames | null {
  useLiveThumbSource()
  return useSyncExternalStore(subscribe, () => frames)
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// ---- derived card thumbnails (idle queue) ------------------------------------

const urls = new Map<string, string>()
const queue = new Map<string, () => string>()
const waiters = new Map<string, Set<() => void>>()
let pumping = false

function pump() {
  if (pumping) return
  pumping = true
  const step = () => {
    const t0 = performance.now()
    for (const [key, compute] of queue) {
      queue.delete(key)
      try {
        urls.set(key, compute())
      } catch {
        /* leave this card on its previous thumbnail */
      }
      waiters.get(key)?.forEach((fn) => fn())
      waiters.delete(key)
      if (performance.now() - t0 > 12) break
    }
    if (queue.size) setTimeout(step, 0)
    else pumping = false
  }
  setTimeout(step, 0)
}

/** Data URL for `key` (computed in the background); falls back to the newest earlier thumbnail for `slot`. */
export function useDerivedThumb(slot: string, src: ThumbSource | null, compute: (img: ImageData) => string): string | undefined {
  const key = src ? `${slot}@${src.version}` : ''
  const [, force] = useState(0)
  const ready = key ? urls.get(key) : undefined
  useEffect(() => {
    if (!src || urls.has(key)) return
    const fn = () => force((n) => n + 1)
    let set = waiters.get(key)
    if (!set) waiters.set(key, (set = new Set()))
    set.add(fn)
    if (!queue.has(key)) {
      queue.set(key, () => compute(src.image))
      pump()
    }
    return () => {
      set.delete(fn)
    }
    // compute is stable per slot
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (ready) {
    lastBySlot.set(slot, ready)
    return ready
  }
  return lastBySlot.get(slot)
}
const lastBySlot = new Map<string, string>()

export function imageToUrl(data: Uint8ClampedArray, w = TW, h = TH): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0)
  return c.toDataURL('image/jpeg', 0.85)
}

/** For tests: whether thumbnails currently come from the user's clip. */
export function liveThumbInfo(): { version: number; fromClip: boolean; transitionFrames: boolean } {
  return { version: source?.version ?? 0, fromClip: !!source?.fromClip, transitionFrames: !!frames }
}

// Test/diagnostic hook (renderer-only, read-only).
;(window as unknown as { __clLiveThumbs: typeof liveThumbInfo }).__clLiveThumbs = liveThumbInfo
