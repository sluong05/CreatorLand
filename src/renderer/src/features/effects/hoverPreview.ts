/**
 * Hover previews: while the pointer rests on an effect or filter card, the
 * main viewer shows that look on the target clip WITHOUT touching the
 * project. Nothing goes through editorStore.apply, so there is no undo step,
 * no autosave and export never sees it; the preview loop draws a derived
 * project (base project + the hovered edit) instead of the real one.
 *
 * Animated effects keep moving while the timeline is paused: the frame hook
 * advances the previewed clip's effect clock (pixel effects) and replays the
 * camera motion (shake, zoom pulse) so the card shows what playback will look
 * like, on the user's own frame.
 */
import { produce } from 'immer'
import type { ResolvedFrame } from '@core/composition/resolve'
import { effectMotion } from '@core/effects/animations'
import { clipEnd } from '@core/model/queries'
import type { Effect, Id, Project } from '@core/model/types'
import type { Micros } from '@core/model/time'
import { editorStore } from '../../state/editor'

export interface HoverPreview {
  /** Identifies the hovered card (e.g. "fx:glitch"). */
  key: string
  clipIds: Id[]
  /** The edit being previewed, applied to a draft of the current project. */
  recipe: (p: Project) => void
  /** Advance effect time while paused (animated effects). */
  animate: boolean
  /**
   * Play this stretch of the timeline in a loop while hovered (TP-024:
   * animations and text templates), instead of holding the playhead frame.
   */
  loop?: { start: number; duration: number }
}

let current: HoverPreview | null = null
let startedAt = 0
const listeners = new Set<() => void>()
let cache: { base: Project; key: string; project: Project } | null = null

export function getHoverPreview(): HoverPreview | null {
  return current
}

export function onHoverPreviewChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit() {
  for (const fn of listeners) fn()
}

export function setHoverPreview(p: HoverPreview): void {
  current = p
  startedAt = performance.now()
  cache = null
  emit()
}

/** Clear the preview (only if `key` is still the active one, when given). */
export function clearHoverPreview(key?: string): void {
  if (!current || (key && current.key !== key)) return
  current = null
  cache = null
  emit()
}

/**
 * Clips a library item applies to: the selected visual clips, else the
 * top-most visible visual clip under the playhead (what the viewer shows).
 */
export function targetClipIds(): Id[] {
  const st = editorStore.getState()
  const sel = st.selection.clipIds.filter((id) => {
    const c = st.project.clips[id]
    return c && c.type !== 'audio'
  })
  if (sel.length) return sel
  const p = st.project
  const t = st.playhead
  for (const track of p.tracks) {
    if (track.hidden || track.kind === 'audio') continue
    const hit = Object.values(p.clips).find((c) => c.trackId === track.id && c.type !== 'audio' && c.start <= t && t < clipEnd(c))
    if (hit) return [hit.id]
  }
  return []
}

/** The project the live viewer should draw (the real one when no preview is active). */
export function previewProject(base: Project): Project {
  if (!current) return base
  if (cache && cache.base === base && cache.key === current.key) return cache.project
  let project = base
  try {
    const recipe = current.recipe
    project = produce(base, (d) => {
      recipe(d as Project)
    })
  } catch {
    project = base
  }
  cache = { base, key: current.key, project }
  return project
}

/** Whether the viewer must keep redrawing while paused (animated preview). */
export function hoverPreviewAnimating(): boolean {
  return !!current?.animate || !!current?.loop
}

/** Pause at each end of a looped window (ms), so the cut is readable. */
const LOOP_HOLD_MS = 250

/**
 * The time the player should show: the playhead, or while a hover preview with
 * a loop (transition cut window TR-012, animation / text template TP-024) is
 * active and the timeline is paused, a time looping over that window.
 */
export function hoverLoopTime(t: Micros, playing: boolean): Micros {
  const loop = current?.loop
  if (!loop || playing || !(loop.duration > 0)) return t
  const spanMs = loop.duration / 1000
  const ms = (performance.now() - startedAt) % (spanMs + LOOP_HOLD_MS * 2)
  const k = Math.min(1, Math.max(0, (ms - LOOP_HOLD_MS) / spanMs))
  return Math.min(loop.start + loop.duration - 1, Math.round(loop.start + k * loop.duration))
}

/**
 * Paused + animated preview: move the previewed clips' effect clock forward
 * by the time since hover started, and apply the extra camera motion that
 * transform effects would have at that later time.
 */
export function hoverFrameHook(frame: ResolvedFrame, project: Project, playing: boolean): ResolvedFrame {
  if (!current?.animate || current.loop || playing) return frame
  const dt = (performance.now() - startedAt) / 1000
  const ids = new Set(current.clipIds)
  return {
    ...frame,
    layers: frame.layers.map((L) => {
      if (!ids.has(L.clipId)) return L
      const clip = project.clips[L.clipId]
      const effects: Effect[] = clip && clip.type !== 'audio' ? clip.visual.effects : []
      const a = effectMotion(effects, L.time)
      const b = effectMotion(effects, L.time + dt)
      const k = b.scale / (a.scale || 1)
      return {
        ...L,
        time: L.time + dt,
        box: {
          ...L.box,
          cx: L.box.cx + (b.dx - a.dx) * frame.width,
          cy: L.box.cy + (b.dy - a.dy) * frame.height,
          width: L.box.width * k,
          height: L.box.height * k,
          rotation: L.box.rotation + (b.rotation - a.rotation)
        }
      }
    })
  }
}

// Test hook (renderer-only): which hover preview is showing.
;(window as unknown as { __clHover?: unknown }).__clHover = { current: () => (current ? { key: current.key, loop: current.loop ?? null } : null) }
