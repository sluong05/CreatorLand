/**
 * Motion path on the preview (KF-013): the selected clip's keyframed position
 * drawn as a line with a dot per position keyframe. Dragging a dot moves that
 * keyframe (one undo step per drag); the playhead is not moved.
 */
import { useMemo, useRef } from 'react'
import { motionPath, moveMotionKey } from '@core/animation/motionPath'
import type { Pt } from '@core/composition/geometry'
import type { Clip, VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'

let gestureSeq = 0

export function MotionPathOverlay({ clip, width, height, px, toCanvas, editable }: { clip: Clip; width: number; height: number; px: number; toCanvas: (e: { clientX: number; clientY: number }) => Pt; editable: boolean }) {
  const path = useMemo(() => motionPath(clip, width, height), [clip, width, height])
  const drag = useRef<{ time: number; key: string; dx: number; dy: number } | null>(null)
  if (!path) return null
  const onDown = (e: React.PointerEvent, k: { time: number; x: number; y: number }) => {
    if (!editable || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const p = toCanvas(e)
    drag.current = { time: k.time, key: `motion-key-${++gestureSeq}`, dx: k.x - p.x, dy: k.y - p.y }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    e.stopPropagation()
    const p = toCanvas(e)
    const x = (p.x + d.dx) / width
    const y = (p.y + d.dy) / height
    editorStore.getState().apply(
      'Move position keyframe',
      (draft) => {
        const c = draft.clips[clip.id] as VisualClip | undefined
        if (c && 'visual' in c) moveMotionKey(c, d.time, x, y)
      },
      { mergeKey: d.key }
    )
  }
  const onUp = (e: React.PointerEvent) => {
    if (!drag.current) return
    e.stopPropagation()
    drag.current = null
  }
  return (
    <g className="canvas-overlay__motion" data-testid="motion-path">
      <polyline points={path.points.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" strokeWidth={1.5 * px} strokeDasharray={`${6 * px} ${4 * px}`} pointerEvents="none" />
      {path.keys.map((k) => (
        <circle
          key={k.time}
          cx={k.x}
          cy={k.y}
          r={5 * px}
          strokeWidth={1.5 * px}
          data-key-time={k.time}
          style={{ cursor: editable ? 'move' : 'default' }}
          onPointerDown={(e) => onDown(e, k)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <title>Position keyframe: drag to move it</title>
        </circle>
      ))}
    </g>
  )
}
