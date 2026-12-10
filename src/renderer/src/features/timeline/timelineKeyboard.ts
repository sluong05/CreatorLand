/**
 * Keyboard operability of the timeline (PR-016). Clips are focusable (one
 * tab stop: the selected clip, else the first clip); with a clip focused:
 *  - ← / →: select and focus the previous / next clip on the same track;
 *  - ↑ / ↓: the clip on the track above / below nearest in time;
 *  - Return: open the clip's properties (focus moves into the panel);
 *  - everything else (Delete, ⌥←/→ nudge, ⌘C, Space...) is the usual shortcut,
 *    acting on the selection, which follows the focus.
 * Mouse clicks don't focus clips, so arrows keep stepping frames after a click.
 */
import { clipEnd, clipsOnTrack, trackIndex } from '@core/model/queries'
import { formatTimecode, type Micros } from '@core/model/time'
import type { Clip, Id, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'

/** Ask the timeline to scroll a clip into view and focus it (detail: clip id). */
export const TIMELINE_FOCUS_CLIP_EVENT = 'creatorland:timeline-focus-clip'

/** "+00:00:01:05" / "−00:00:00:12" for drag readouts. */
export function signedTimecode(delta: Micros, fps: number): string {
  return `${delta < 0 ? '−' : '+'}${formatTimecode(Math.abs(delta), fps)}`
}

/** Accessible name of a clip on the timeline. */
export function clipAriaLabel(clip: Clip): string {
  const kind = clip.type === 'image' ? 'Photo' : clip.type[0].toUpperCase() + clip.type.slice(1)
  const name = clip.type === 'text' ? clip.text.content || clip.name : clip.name
  return `${kind} clip ${name}, starts at ${(clip.start / 1e6).toFixed(2)} s, ${(clip.duration / 1e6).toFixed(2)} s long${clip.enabled ? '' : ', disabled'}`
}

/** The clip next to `clip` in a direction, or null. */
export function neighbourClip(p: Project, clip: Clip, dir: 'left' | 'right' | 'up' | 'down'): Clip | null {
  if (dir === 'left' || dir === 'right') {
    const list = clipsOnTrack(p, clip.trackId).sort((a, b) => a.start - b.start)
    const i = list.findIndex((c) => c.id === clip.id)
    return list[i + (dir === 'left' ? -1 : 1)] ?? null
  }
  const ti = trackIndex(p, clip.trackId)
  // Walk past empty tracks to the next one with clips.
  for (let k = ti + (dir === 'up' ? -1 : 1); k >= 0 && k < p.tracks.length; k += dir === 'up' ? -1 : 1) {
    const list = clipsOnTrack(p, p.tracks[k].id)
    if (!list.length) continue
    const mid = clip.start + clip.duration / 2
    const dist = (c: Clip) => (mid >= c.start && mid < clipEnd(c) ? 0 : Math.min(Math.abs(c.start - mid), Math.abs(clipEnd(c) - mid)))
    return list.reduce((best, c) => (dist(c) < dist(best) ? c : best))
  }
  return null
}

/** Select a clip and move keyboard focus to it. */
export function focusClip(id: Id): void {
  editorStore.getState().select([id], { expandGroups: false })
  window.dispatchEvent(new CustomEvent(TIMELINE_FOCUS_CLIP_EVENT, { detail: id }))
}

/** Move focus into the properties panel (Return on a clip). */
export function focusProperties(): boolean {
  const panel = document.querySelector('.properties')
  const target = panel?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex="0"]')
  if (!target) return false
  target.focus()
  return true
}

const DIRS: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }

/** Key handler of a focused clip. */
export function onClipKeyDown(e: React.KeyboardEvent, clip: Clip): void {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const st = editorStore.getState()
  if (DIRS[e.key] && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()
    const c = st.project.clips[clip.id]
    const next = c ? neighbourClip(st.project, c, DIRS[e.key]) : null
    if (next) focusClip(next.id)
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    if (!st.selection.clipIds.includes(clip.id)) st.select([clip.id])
    // The panel renders the clip's properties on the next frame.
    requestAnimationFrame(() => void focusProperties())
  }
}
