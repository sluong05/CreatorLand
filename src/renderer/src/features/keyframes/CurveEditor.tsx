/**
 * Keyframe graph editor: the easing curve of one segment (from a key to the
 * next) with two draggable bezier handles, plus one-click curve presets.
 *
 * x is time from this key to the next, y is how far the value has moved
 * (0 = this key's value, 1 = the next key's). Handles may go above 1 or below
 * 0 for overshoot / anticipation. One drag = one undo step.
 */
import { useRef, useState } from 'react'
import { BEZIER_Y_MAX, BEZIER_Y_MIN, CURVE_PRESETS, bezierPoint, clampHandles, easingAsBezier, evalBezier } from '@core/animation/bezier'
import { formatTimecode } from '@core/model/time'
import { setKeyframeCurve, type KeyframeRef } from '@core/timeline/keyframeOps'
import type { BezierHandles, Clip, Keyframe } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { applyKf } from './keyframeState'

const W = 232
const H = 168
const PAD_X = 12
/** Vertical room for the editable y range (BEZIER_Y_MIN..BEZIER_Y_MAX). */
const Y_SPAN = BEZIER_Y_MAX - BEZIER_Y_MIN

const sx = (x: number) => PAD_X + x * (W - PAD_X * 2)
const sy = (y: number) => H - 6 - ((y - BEZIER_Y_MIN) / Y_SPAN) * (H - 12)
const ux = (px: number) => (px - PAD_X) / (W - PAD_X * 2)
const uy = (py: number) => BEZIER_Y_MIN + ((H - 6 - py) / (H - 12)) * Y_SPAN

let gestureSeq = 0

export function CurveEditor({ clip, path, keyframe, next, format }: { clip: Clip; path: string; keyframe: Keyframe; next: Keyframe; format: (v: number) => string }) {
  const fps = useEditor((s) => s.project.settings.fps)
  const playhead = useEditor((s) => s.playhead)
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<{ handle: 0 | 1; gesture: string } | null>(null)
  const handles: BezierHandles = keyframe.easing === 'bezier' ? easingAsBezier('bezier', keyframe.bezier) : easingAsBezier(keyframe.easing)
  const ref: KeyframeRef = { path, id: keyframe.id }
  const exact = keyframe.easing === 'bezier' || keyframe.easing === 'linear'

  const setCurve = (h: readonly number[], label: string, gesture?: string) => applyKf(label, (p) => setKeyframeCurve(p, clip.id, [ref], h), gesture)

  const pointerToHandle = (e: React.PointerEvent): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const py = ((e.clientY - r.top) / r.height) * H
    return [ux(px), uy(py)]
  }

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return
    const [x, y] = pointerToHandle(e)
    const h = [...handles]
    h[drag.handle * 2] = x
    h[drag.handle * 2 + 1] = e.shiftKey ? Math.round(y * 10) / 10 : y
    setCurve(clampHandles(h), 'Edit keyframe curve', drag.gesture)
  }

  // Curve path (drawn from the parametric form, so overshoot shows correctly).
  let d = ''
  if (keyframe.easing === 'hold') d = `M${sx(0)},${sy(0)} H${sx(1)} V${sy(1)}`
  else
    for (let i = 0; i <= 48; i++) {
      const [x, y] = bezierPoint(handles, i / 48)
      d += `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`
    }
  const span = next.time - keyframe.time
  const local = playhead - clip.start
  const inSeg = span > 0 && local >= keyframe.time && local <= next.time
  const px = inSeg ? (local - keyframe.time) / span : 0
  const py = inSeg ? evalBezier(handles, px) : 0

  return (
    <div className="kf-curve" data-testid="kf-curve-editor" data-kf-id={keyframe.id}>
      <div className="kf-curve__meta">
        <span>
          {format(keyframe.value)} → {format(next.value)}
        </span>
        <span className="mono">{formatTimecode(span, fps)}</span>
      </div>
      <svg
        ref={svgRef}
        className="kf-curve__graph"
        viewBox={`0 0 ${W} ${H}`}
        width={W}
        height={H}
        onPointerMove={onMove}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        role="img"
        aria-label="Keyframe easing curve"
      >
        <rect className="kf-curve__box" x={sx(0)} y={sy(1)} width={sx(1) - sx(0)} height={sy(0) - sy(1)} />
        <line className="kf-curve__guide" x1={sx(0)} y1={sy(0)} x2={sx(1)} y2={sy(1)} />
        {keyframe.easing !== 'hold' && (
          <>
            <line className="kf-curve__arm" x1={sx(0)} y1={sy(0)} x2={sx(handles[0])} y2={sy(handles[1])} />
            <line className="kf-curve__arm" x1={sx(1)} y1={sy(1)} x2={sx(handles[2])} y2={sy(handles[3])} />
          </>
        )}
        <path className="kf-curve__path" d={d} data-testid="kf-curve-path" />
        <circle className="kf-curve__key" cx={sx(0)} cy={sy(0)} r={4} />
        <circle className="kf-curve__key" cx={sx(1)} cy={sy(1)} r={4} />
        {inSeg && <circle className="kf-curve__now" cx={sx(px)} cy={sy(py)} r={3.5} />}
        {keyframe.easing !== 'hold' &&
          ([0, 1] as const).map((hIdx) => (
            <circle
              key={hIdx}
              className={`kf-curve__handle${drag?.handle === hIdx ? ' is-dragging' : ''}`}
              data-testid={`kf-curve-handle-${hIdx}`}
              cx={sx(handles[hIdx * 2])}
              cy={sy(handles[hIdx * 2 + 1])}
              r={6}
              onPointerDown={(e) => {
                e.preventDefault()
                e.stopPropagation()
                ;(e.currentTarget.ownerSVGElement ?? svgRef.current)?.setPointerCapture?.(e.pointerId)
                setDrag({
                  handle: hIdx,
                  gesture: `kf-curve:${keyframe.id}:${++gestureSeq}`
                })
              }}
            />
          ))}
      </svg>
      {!exact && keyframe.easing !== 'hold' && <p className="library-note">Drag a handle to turn this into a custom curve.</p>}
      <div className="kf-curve__presets">
        {CURVE_PRESETS.map((p) => {
          const on = keyframe.easing === 'bezier' && keyframe.bezier?.every((v, i) => Math.abs(v - p.handles[i]) < 1e-3)
          let pd = ''
          for (let i = 0; i <= 16; i++) {
            const [x, y] = bezierPoint(p.handles, i / 16)
            pd += `${i ? 'L' : 'M'}${(2 + x * 20).toFixed(1)},${(19 - ((y - BEZIER_Y_MIN) / Y_SPAN) * 18).toFixed(1)}`
          }
          return (
            <button
              key={p.id}
              type="button"
              className={`kf-curve__preset${on ? ' is-on' : ''}`}
              data-testid={`kf-curve-preset-${p.id}`}
              data-tooltip={p.label}
              aria-label={`${p.label} curve`}
              onClick={() => setCurve(p.handles, `Keyframe curve: ${p.label}`)}
            >
              <svg viewBox="0 0 24 20" width={24} height={20} aria-hidden>
                <path d={pd} />
              </svg>
            </button>
          )
        })}
      </div>
    </div>
  )
}
