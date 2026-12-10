/**
 * Mask outline + pen tool on the preview canvas (rendered inside CanvasOverlay's
 * SVG, whose viewBox is the project canvas in px).
 *
 * - Any selected layer with a mask shows a dashed outline of the mask.
 * - In pen mode (usePenMode.clipId === layer) the layer's pen path is editable:
 *   click to add an anchor (drag while clicking pulls out symmetric bezier
 *   handles), click the first anchor to close the path, drag anchors and
 *   handles (Alt breaks the handle symmetry), double-click an anchor to toggle
 *   smooth / sharp, Delete removes the selected anchor, Enter / Esc finishes.
 *   Edits go through core/mask/penOps, so an animated path gets a path key at
 *   the playhead instead of losing its animation.
 */
import { useEffect, useRef } from 'react'
import type { VisualLayer } from '@core/composition/resolve'
import { canvasToLayerPx, canvasToMaskUnit, layerPxToCanvas, maskOutlineSvg, maskUnitToCanvas, maskWithDefaults } from '@core/mask/shapes'
import { dragMask, handlePosition, handlesFor, type MaskGeometry, type MaskHandle } from '@core/mask/maskGizmo'
import { setAnimatable } from '@core/composition/canvasEdit'
import { applyKf } from '../keyframes/keyframeState'
import { useMaskEdit } from './maskEditMode'
import { appendPoint, deletePoint, pointsAt, setPoints, toggleSmooth } from '@core/mask/penOps'
import type { MaskPoint, VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { clipLocal } from '../keyframes/keyframeState'
import { usePenMode } from './penMode'

type Drag =
  | { kind: 'new'; key: string; index: number; anchor: { x: number; y: number } }
  | { kind: 'anchor'; key: string; index: number; start: { x: number; y: number }; orig: MaskPoint[] }
  | { kind: 'handle'; key: string; index: number; which: 'in' | 'out'; orig: MaskPoint[] }

let seq = 0

function clipAndLocal(id: string): { clip: VisualClip; local: number } | null {
  const st = editorStore.getState()
  const c = st.project.clips[id] as VisualClip | undefined
  if (!c || !('visual' in c)) return null
  return { clip: c, local: clipLocal(c, st.playhead).local }
}

function editPath(id: string, label: string, key: string, fn: (c: VisualClip, local: number) => void): void {
  const st = editorStore.getState()
  st.apply(
    label,
    (p) => {
      const c = p.clips[id] as VisualClip | undefined
      if (!c) return
      fn(c, clipLocal(c, st.playhead).local)
    },
    { mergeKey: key }
  )
}

interface Props {
  layer: VisualLayer
  px: number
  toCanvas(e: { clientX: number; clientY: number }): { x: number; y: number }
  width: number
  height: number
  /** False on a locked track: outline only. */
  editable: boolean
}

export function MaskOverlay({ layer, px, toCanvas, width, height, editable }: Props) {
  const penId = usePenMode((s) => s.clipId)
  const selected = usePenMode((s) => s.selected)
  const setPen = usePenMode((s) => s.set)
  const select = usePenMode((s) => s.select)
  const drag = useRef<Drag | null>(null)
  const maskEditId = useMaskEdit((s) => s.clipId)
  const m = maskWithDefaults(layer.mask)
  const editing = editable && penId === layer.clipId && m.shape === 'pen'

  // Keyboard while drawing: Delete removes the selected anchor, Enter / Esc finish.
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        setPen(null)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected != null) {
        e.preventDefault()
        e.stopPropagation()
        editPath(layer.clipId, 'Delete mask point', `mdel-${++seq}`, (c) => deletePoint(c, selected))
        select(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [editing, selected, layer.clipId, setPen, select])

  if (m.shape === 'none') return null
  const outline = maskOutlineSvg(layer.box, m, editing && !m.closed)
  if (!editing && editable && maskEditId === layer.clipId) return <MaskGizmo layer={layer} px={px} toCanvas={toCanvas} outline={outline} />
  if (!editing) return outline ? <path className="mask-overlay__outline" d={outline} strokeWidth={1.2 * px} strokeDasharray={`${5 * px} ${4 * px}`} data-testid="mask-outline" /> : null

  const pts = m.points
  const unit = (e: { clientX: number; clientY: number }) => {
    const p = toCanvas(e)
    return canvasToMaskUnit(layer.box, m, p.x, p.y)
  }
  const canvasOf = (u: number, v: number) => maskUnitToCanvas(layer.box, m, u, v)

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (m.closed) {
      select(null)
      return
    }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const u = unit(e)
    const key = `madd-${++seq}`
    const index = pts.length
    editPath(layer.clipId, 'Add mask point', key, (c) => appendPoint(c, { x: u.x, y: u.y, inX: 0, inY: 0, outX: 0, outY: 0 }))
    select(index)
    drag.current = { kind: 'new', key, index, anchor: u }
  }

  const onAnchorDown = (e: React.PointerEvent, i: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (i === 0 && !m.closed && pts.length >= 3) {
      editPath(layer.clipId, 'Close mask path', `mclose-${++seq}`, (c) => void (c.visual.mask.closed = true))
      return
    }
    const cl = clipAndLocal(layer.clipId)
    if (!cl) return
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    select(i)
    drag.current = { kind: 'anchor', key: `mmove-${++seq}`, index: i, start: unit(e), orig: pointsAt(cl.clip, cl.local) }
  }

  const onHandleDown = (e: React.PointerEvent, i: number, which: 'in' | 'out') => {
    if (e.button !== 0) return
    e.stopPropagation()
    const cl = clipAndLocal(layer.clipId)
    if (!cl) return
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    select(i)
    drag.current = { kind: 'handle', key: `mhandle-${++seq}`, index: i, which, orig: pointsAt(cl.clip, cl.local) }
  }

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    e.stopPropagation()
    const u = unit(e)
    if (d.kind === 'new') {
      const dx = u.x - d.anchor.x
      const dy = u.y - d.anchor.y
      editPath(layer.clipId, 'Add mask point', d.key, (c, local) => {
        const now = pointsAt(c, local)
        if (!now[d.index]) return
        now[d.index] = { ...now[d.index], outX: dx, outY: dy, inX: -dx, inY: -dy }
        setPoints(c, now, local)
      })
    } else if (d.kind === 'anchor') {
      const dx = u.x - d.start.x
      const dy = u.y - d.start.y
      editPath(layer.clipId, 'Move mask point', d.key, (c, local) => {
        const now = d.orig.map((p) => ({ ...p }))
        if (!now[d.index]) return
        now[d.index].x += dx
        now[d.index].y += dy
        setPoints(c, now, local)
      })
    } else {
      editPath(layer.clipId, 'Adjust mask curve', d.key, (c, local) => {
        const now = d.orig.map((p) => ({ ...p }))
        const p = now[d.index]
        if (!p) return
        const ox = u.x - p.x
        const oy = u.y - p.y
        if (d.which === 'out') {
          p.outX = ox
          p.outY = oy
          if (!e.altKey) {
            p.inX = -ox
            p.inY = -oy
          }
        } else {
          p.inX = ox
          p.inY = oy
          if (!e.altKey) {
            p.outX = -ox
            p.outY = -oy
          }
        }
        setPoints(c, now, local)
      })
    }
  }

  const onUp = (e: React.PointerEvent) => {
    if (drag.current) e.stopPropagation()
    drag.current = null
  }

  const onAnchorDouble = (e: React.MouseEvent, i: number) => {
    e.stopPropagation()
    editPath(layer.clipId, 'Smooth mask point', `msmooth-${++seq}`, (c, local) => setPoints(c, toggleSmooth(pointsAt(c, local), i), local))
  }

  const r = 5 * px
  return (
    <g className="mask-overlay" data-testid="mask-pen-overlay" data-closed={m.closed ? '1' : '0'} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <rect
        className="mask-overlay__capture"
        x={-width}
        y={-height}
        width={width * 3}
        height={height * 3}
        onPointerDown={onBackgroundDown}
        onDoubleClick={(e) => e.stopPropagation()}
        style={{ cursor: m.closed ? 'default' : 'crosshair' }}
        data-testid="mask-pen-capture"
      />
      {outline && <path className="mask-overlay__path" d={outline} strokeWidth={1.5 * px} />}
      {pts.map((p, i) => {
        const a = canvasOf(p.x, p.y)
        const hasHandles = p.inX || p.inY || p.outX || p.outY
        const hin = canvasOf(p.x + p.inX, p.y + p.inY)
        const hout = canvasOf(p.x + p.outX, p.y + p.outY)
        const sel = selected === i
        return (
          <g key={i}>
            {hasHandles && (sel || pts.length < 40) ? (
              <>
                <line className="mask-overlay__arm" x1={hin.x} y1={hin.y} x2={hout.x} y2={hout.y} strokeWidth={px} />
                <circle className="mask-overlay__handle" cx={hin.x} cy={hin.y} r={r * 0.7} strokeWidth={px} onPointerDown={(e) => onHandleDown(e, i, 'in')} data-pen-handle={`${i}-in`} />
                <circle className="mask-overlay__handle" cx={hout.x} cy={hout.y} r={r * 0.7} strokeWidth={px} onPointerDown={(e) => onHandleDown(e, i, 'out')} data-pen-handle={`${i}-out`} />
              </>
            ) : null}
            <rect
              className={`mask-overlay__anchor${sel ? ' is-selected' : ''}${i === 0 && !m.closed && pts.length >= 3 ? ' is-closer' : ''}`}
              x={a.x - r}
              y={a.y - r}
              width={r * 2}
              height={r * 2}
              strokeWidth={1.4 * px}
              onPointerDown={(e) => onAnchorDown(e, i)}
              onDoubleClick={(e) => onAnchorDouble(e, i)}
              data-pen-point={i}
            >
              {i === 0 && !m.closed && pts.length >= 3 ? <title>Click to close the path</title> : null}
            </rect>
          </g>
        )
      })}
    </g>
  )
}

const GEOMETRY_KEYS = ['centerX', 'centerY', 'width', 'height', 'rotation', 'feather', 'roundness'] as const

const HANDLE_LABEL: Record<MaskHandle['kind'], string> = {
  move: 'Move mask',
  resize: 'Resize mask',
  rotate: 'Rotate mask',
  feather: 'Mask feather',
  round: 'Mask roundness'
}

const handleId = (h: MaskHandle) => (h.kind === 'resize' ? `${h.hx},${h.hy}` : h.kind)

/**
 * Handles for a shape mask (MK-010): drag the shape to move it, edge/corner
 * squares to resize (Shift keeps the aspect on corners, Alt from the centre),
 * the knob to rotate (Shift snaps to 15°), the arrow below to feather and the
 * corner dot to round corners. Each drag is one undo step; animated values
 * get a key at the playhead (setAnimatable).
 */
function MaskGizmo({ layer, px, toCanvas, outline }: { layer: VisualLayer; px: number; toCanvas: Props['toCanvas']; outline: string | null }) {
  const set = useMaskEdit((s) => s.set)
  const drag = useRef<{ handle: MaskHandle; start: MaskGeometry; from: { x: number; y: number }; key: string } | null>(null)
  const box = layer.box
  const w = Math.abs(box.width)
  const h = Math.abs(box.height)
  const m = maskWithDefaults(layer.mask)
  // Layer px per screen px: canvas px and layer px share a scale.
  const lpx = px

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        set(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [set])

  const layerPt = (e: { clientX: number; clientY: number }) => {
    const p = toCanvas(e)
    return canvasToLayerPx(box, p.x, p.y)
  }
  const down = (e: React.PointerEvent, handle: MaskHandle) => {
    if (e.button !== 0) return
    e.stopPropagation()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    const start = Object.fromEntries(GEOMETRY_KEYS.map((k) => [k, m[k]])) as MaskGeometry
    drag.current = { handle, start, from: layerPt(e), key: `mask-gizmo-${++seq}` }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    e.stopPropagation()
    const patch = dragMask({
      handle: d.handle,
      start: d.start,
      from: d.from,
      to: layerPt(e),
      w,
      h,
      px: lpx,
      proportional: e.shiftKey,
      fromCenter: e.altKey,
      snapDeg: e.shiftKey ? 15 : null
    })
    const st = editorStore.getState()
    applyKf(
      HANDLE_LABEL[d.handle.kind],
      (p) => {
        const c = p.clips[layer.clipId] as VisualClip | undefined
        if (!c || !('visual' in c)) return
        const local = clipLocal(c, st.playhead).local
        for (const [k, v] of Object.entries(patch)) if (Number.isFinite(v)) setAnimatable(c, `visual.mask.${k}`, v as number, local)
      },
      d.key
    )
  }
  const up = (e: React.PointerEvent) => {
    if (drag.current) e.stopPropagation()
    drag.current = null
  }
  const at = (hd: MaskHandle) => {
    const lp = handlePosition(m, w, h, hd, lpx)
    return layerPxToCanvas(box, lp.x, lp.y)
  }
  const handles = handlesFor(m.shape)
  const top = at({ kind: 'resize', hx: 0, hy: -1 })
  const bottom = at({ kind: 'resize', hx: 0, hy: 1 })
  const hs = 7 * px
  const angle = box.rotation + (box.flipH !== box.flipV ? -m.rotation : m.rotation)
  return (
    <g className="mask-gizmo" data-testid="mask-gizmo" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {outline && (
        <path className="mask-gizmo__body" d={outline} strokeWidth={1.5 * px} onPointerDown={(e) => down(e, { kind: 'move' })} data-mask-handle="move">
          <title>Drag to move the mask</title>
        </path>
      )}
      {handles.map((hd) => {
        const id = handleId(hd)
        const c = at(hd)
        if (hd.kind === 'move') return <circle key={id} className="mask-gizmo__center" cx={c.x} cy={c.y} r={4 * px} strokeWidth={px} onPointerDown={(e) => down(e, hd)} data-mask-handle="center" />
        if (hd.kind === 'rotate') {
          const base = m.shape === 'linear' ? at({ kind: 'move' }) : top
          return (
            <g key={id}>
              <line className="mask-gizmo__arm" x1={base.x} y1={base.y} x2={c.x} y2={c.y} strokeWidth={px} />
              <circle className="mask-gizmo__rotate" cx={c.x} cy={c.y} r={5.5 * px} strokeWidth={1.4 * px} onPointerDown={(e) => down(e, hd)} data-mask-handle="rotate">
                <title>Rotate the mask (Shift snaps to 15°)</title>
              </circle>
            </g>
          )
        }
        if (hd.kind === 'feather') {
          const base = m.shape === 'linear' ? at({ kind: 'move' }) : bottom
          return (
            <g key={id}>
              <line className="mask-gizmo__arm" x1={base.x} y1={base.y} x2={c.x} y2={c.y} strokeWidth={px} strokeDasharray={`${3 * px} ${3 * px}`} />
              <path
                className="mask-gizmo__feather"
                d={`M ${c.x - 6 * px} ${c.y - 3 * px} L ${c.x} ${c.y + 5 * px} L ${c.x + 6 * px} ${c.y - 3 * px} Z`}
                transform={`rotate(${angle} ${c.x} ${c.y})`}
                strokeWidth={px}
                onPointerDown={(e) => down(e, hd)}
                data-mask-handle="feather"
              >
                <title>Drag to soften the mask edge</title>
              </path>
            </g>
          )
        }
        if (hd.kind === 'round') return <circle key={id} className="mask-gizmo__round" cx={c.x} cy={c.y} r={3.5 * px} strokeWidth={px} onPointerDown={(e) => down(e, hd)} data-mask-handle="round"><title>Drag to round the corners</title></circle>
        return (
          <rect
            key={id}
            className="mask-gizmo__handle"
            x={c.x - hs / 2}
            y={c.y - hs / 2}
            width={hs}
            height={hs}
            strokeWidth={1.2 * px}
            transform={`rotate(${angle} ${c.x} ${c.y})`}
            onPointerDown={(e) => down(e, hd)}
            data-mask-handle={id}
          />
        )
      })}
    </g>
  )
}
