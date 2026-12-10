/**
 * Keyframe diamonds drawn along the bottom of a SELECTED timeline clip, one per
 * time at which the clip has keys (all properties combined, CapCut-style).
 *  - click: select those keys and move the playhead to them (Shift adds)
 *  - drag: move them in time (frame-snapped, one undo step)
 *  - right-click: interpolation and delete
 *  - Delete / Backspace (while keys are selected): delete them
 *  - drag across the keyframe lane (the strip along the bottom): box-select the
 *    diamonds in that span (Shift adds); drag any selected diamond to move them all (KF-009)
 *  - ⌘C / ⌘V: copy the selected keys, paste them on a clip at the playhead (KF-010)
 */
import { memo, useState } from 'react'
import { keyframeColumns } from '@core/model/keyframes'
import { US_PER_SECOND, type Micros } from '@core/model/time'
import { EASINGS, moveKeyframes, removeKeyframes, setKeyframeEasing, type KeyframeRef } from '@core/timeline/keyframeOps'
import type { Clip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { openContextMenu } from '../../ui/ContextMenu'
import { DiamondIcon } from '../keyframes/KeyframeButton'
import { applyKf, useKeyframeSelection } from '../keyframes/keyframeState'

let gestureSeq = 0

function ClipKeyframesImpl({ clip, pps }: { clip: Clip; pps: number }) {
  const sel = useKeyframeSelection((s) => (s.clipId === clip.id ? s.refs : null))
  const [box, setBox] = useState<{ x0: number; x1: number } | null>(null)
  const cols = keyframeColumns(clip.keyframes)
  const width = (clip.duration / US_PER_SECOND) * pps
  if (!cols.length) return null
  const fps = editorStore.getState().project.settings.fps
  const frame = US_PER_SECOND / fps

  const onPointerDown = (e: React.PointerEvent, refs: KeyframeRef[], time: Micros) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const ks = useKeyframeSelection.getState()
    const current = ks.clipId === clip.id ? ks.refs : []
    const isSel = refs.every((r) => current.some((c) => c.id === r.id))
    const next = e.shiftKey ? (isSel ? current.filter((c) => !refs.some((r) => r.id === c.id)) : [...current, ...refs]) : isSel ? current : refs
    ks.select(clip.id, next)
    editorStore.getState().setPlayhead(clip.start + time)
    const moving = next.length ? next : refs
    const startX = e.clientX
    const key = `kf-drag-${++gestureSeq}`
    const anchor = moving[0]
    const origin = clip.keyframes[anchor.path]?.find((k) => k.id === anchor.id)?.time ?? time
    let applied = 0
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const want = Math.round(((ev.clientX - startX) / pps) * US_PER_SECOND / frame) * frame
      if (Math.abs(ev.clientX - startX) < 3 || want === applied) return
      applyKf('Move keyframes', (p) => moveKeyframes(p, clip.id, moving, want - applied), key)
      const c = editorStore.getState().project.clips[clip.id]
      const now = c?.keyframes[anchor.path]?.find((k) => k.id === anchor.id)?.time
      if (now !== undefined) {
        applied = now - origin
        editorStore.getState().setPlayhead(clip.start + now)
      }
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const onContextMenu = (e: React.MouseEvent, refs: KeyframeRef[]) => {
    const ks = useKeyframeSelection.getState()
    const current = ks.clipId === clip.id ? ks.refs : []
    const target = refs.every((r) => current.some((c) => c.id === r.id)) && current.length ? current : refs
    ks.select(clip.id, target)
    openContextMenu(e, [
      ...EASINGS.map((ez) => ({ label: `Interpolation: ${ez.label}`, onSelect: () => applyKf('Keyframe interpolation', (p) => setKeyframeEasing(p, clip.id, target, ez.id)) })),
      'separator' as const,
      {
        label: target.length > 1 ? `Delete ${target.length} keyframes` : 'Delete keyframe',
        shortcut: '⌫',
        danger: true,
        onSelect: () => {
          applyKf('Delete keyframes', (p) => removeKeyframes(p, clip.id, target))
          useKeyframeSelection.getState().clear()
        }
      }
    ])
  }

  /** Box selection on the lane: every column whose diamond lies between the two x positions. */
  const onLaneDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const lane = e.currentTarget as HTMLElement
    const strip = lane.parentElement!
    const xAt = (cx: number) => Math.max(0, Math.min(width, cx - strip.getBoundingClientRect().left))
    const x0 = xAt(e.clientX)
    const ks = useKeyframeSelection.getState()
    const base = e.shiftKey && ks.clipId === clip.id ? ks.refs : []
    let moved = false
    lane.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const x1 = xAt(ev.clientX)
      if (!moved && Math.abs(x1 - x0) < 3) return
      moved = true
      setBox({ x0, x1 })
      const t0 = (Math.min(x0, x1) / pps) * US_PER_SECOND
      const t1 = (Math.max(x0, x1) / pps) * US_PER_SECOND
      const hits = cols.filter((c) => c.time >= t0 - frame / 2 && c.time <= t1 + frame / 2).flatMap((c) => c.refs)
      const ids = new Set(base.map((r) => r.id))
      useKeyframeSelection.getState().select(clip.id, [...base, ...hits.filter((r) => !ids.has(r.id))])
    }
    const up = (ev: PointerEvent) => {
      lane.removeEventListener('pointermove', move)
      lane.removeEventListener('pointerup', up)
      lane.removeEventListener('pointercancel', up)
      setBox(null)
      if (!moved) {
        // A plain click on the lane seeks there, like a click on the clip.
        if (!e.shiftKey) useKeyframeSelection.getState().clear()
        editorStore.getState().setPlayhead(Math.round(clip.start + (xAt(ev.clientX) / pps) * US_PER_SECOND))
      }
    }
    lane.addEventListener('pointermove', move)
    lane.addEventListener('pointerup', up)
    lane.addEventListener('pointercancel', up)
  }

  return (
    <div className="clip__keyframes">
      <div className="clip__kf-lane" data-testid="kf-lane" onPointerDown={onLaneDown} />
      {box && <div className="clip__kf-box" style={{ left: Math.min(box.x0, box.x1), width: Math.abs(box.x1 - box.x0) }} />}
      {cols.map((col) => {
        const isSel = !!sel && col.refs.some((r) => sel.some((s) => s.id === r.id))
        return (
          <button
            key={col.refs[0].id}
            type="button"
            className={`clip__kf${isSel ? ' is-selected' : ''}`}
            style={{ left: Math.max(7, Math.min(width - 7, (col.time / US_PER_SECOND) * pps)) }}
            data-kf-time={col.time}
            aria-label={`Keyframe at ${(col.time / US_PER_SECOND).toFixed(2)}s (${col.refs.length} propert${col.refs.length > 1 ? 'ies' : 'y'})`}
            onPointerDown={(e) => onPointerDown(e, col.refs, col.time)}
            onContextMenu={(e) => onContextMenu(e, col.refs)}
          >
            <DiamondIcon filled size={9} />
          </button>
        )
      })}
    </div>
  )
}

export const ClipKeyframes = memo(ClipKeyframesImpl)
