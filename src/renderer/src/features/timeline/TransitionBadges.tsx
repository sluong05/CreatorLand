/**
 * Transitions on the timeline: one badge per transition, centred on its cut
 * and as wide as the transition (half in each clip). Click selects it (the
 * Properties panel then edits it), Delete removes it, right-click opens its
 * menu, and dragging either edge changes its duration (one undo step per
 * drag; clamped by the two clips).
 *
 * The badge is shorter than the lane so the clips' trim handles at the cut
 * stay reachable above and below it.
 */
import { memo, useCallback } from 'react'
import { Blend } from 'lucide-react'
import { snapToFrame, type Micros } from '@core/model/time'
import type { Id, Transition } from '@core/model/types'
import { transitionName } from '@core/effects/transitions'
import { updateTransition } from '@core/timeline/transitions'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { openContextMenu } from '../../ui/ContextMenu'
import { formatCombo, getShortcuts } from '../../platform/shortcuts'
import { applyToAllCuts, removeTransitionById } from './transitionActions'
import { toT, toX } from './geometry'
import './transitions.css'

let seq = 0

export const BADGE_MIN_W = 16

/** Where a transition's badge sits on its lane (px). */
export function badgeRect(cut: Micros, duration: Micros, pps: number): { left: number; width: number } {
  const width = Math.max(BADGE_MIN_W, toX(duration, pps))
  return { left: toX(cut, pps) - width / 2, width }
}

function Badge({ tr, cut, pps, selected, locked }: { tr: Transition; cut: Micros; pps: number; selected: boolean; locked: boolean }) {
  const { left, width } = badgeRect(cut, tr.duration, pps)
  const secs = (tr.duration / 1e6).toFixed(1)

  const onDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return
      e.stopPropagation()
      e.preventDefault()
      editorStore.getState().selectTransition(tr.id)
    },
    [tr.id]
  )

  const onEdgeDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return
      e.stopPropagation()
      e.preventDefault()
      const st = editorStore.getState()
      st.selectTransition(tr.id)
      if (locked) return toast('Unlock the track first')
      const el = e.currentTarget as HTMLElement
      const lane = el.closest('.lane') as HTMLElement | null
      if (!lane) return
      el.setPointerCapture(e.pointerId)
      const key = `transition-edge-${++seq}`
      const move = (ev: PointerEvent) => {
        const s = editorStore.getState()
        const t = toT(ev.clientX - lane.getBoundingClientRect().left, s.pxPerSecond)
        const wanted = snapToFrame(2 * Math.abs(t - cut), s.project.settings.fps)
        if (wanted === s.project.transitions[tr.id]?.duration) return
        s.apply('Transition duration', (p) => void updateTransition(p, tr.id, { duration: wanted }), { mergeKey: key })
      }
      const up = () => {
        el.removeEventListener('pointermove', move)
        el.removeEventListener('pointerup', up)
        el.removeEventListener('pointercancel', up)
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', up)
      el.addEventListener('pointercancel', up)
    },
    [tr.id, cut, locked]
  )

  const onMenu = useCallback(
    (e: React.MouseEvent) => {
      editorStore.getState().selectTransition(tr.id)
      const del = getShortcuts().delete[0]
      openContextMenu(e, [
        { label: 'Apply to all cuts on this track', onSelect: () => void applyToAllCuts(tr.trackId, tr.type, tr.duration, tr) },
        'separator',
        { label: 'Remove transition', shortcut: del ? formatCombo(del) : undefined, danger: true, onSelect: () => void removeTransitionById(tr.id) }
      ])
    },
    [tr]
  )

  return (
    <div
      className={`tr-badge${selected ? ' is-selected' : ''}`}
      style={{ left, width }}
      data-transition-id={tr.id}
      data-testid="transition-badge"
      title={`${transitionName(tr.type)} · ${secs} s (drag an edge to change the length)`}
      onPointerDown={onDown}
      onContextMenu={onMenu}
    >
      <div className="tr-badge__edge tr-badge__edge--start" onPointerDown={onEdgeDown} />
      <Blend size={11} className="tr-badge__icon" aria-hidden />
      {width >= 64 && <span className="tr-badge__label">{secs}s</span>}
      <div className="tr-badge__edge tr-badge__edge--end" onPointerDown={onEdgeDown} />
    </div>
  )
}

function TransitionBadgesImpl({ trackId, pps, locked, view0, view1 }: { trackId: Id; pps: number; locked: boolean; view0: Micros; view1: Micros }) {
  const transitions = useEditor((s) => s.project.transitions)
  const clips = useEditor((s) => s.project.clips)
  const selectedId = useEditor((s) => s.selection.transitionId ?? null)
  const items: { tr: Transition; cut: Micros }[] = []
  for (const tr of Object.values(transitions)) {
    if (tr.trackId !== trackId) continue
    const to = clips[tr.toClipId]
    if (!to) continue
    if (to.start + tr.duration < view0 || to.start - tr.duration > view1) continue
    items.push({ tr, cut: to.start })
  }
  return (
    <>
      {items.map(({ tr, cut }) => (
        <Badge key={tr.id} tr={tr} cut={cut} pps={pps} selected={tr.id === selectedId} locked={locked} />
      ))}
    </>
  )
}

export const TransitionBadges = memo(TransitionBadgesImpl)
