/**
 * On-canvas editing of a selected blur region (core/timeline/blurRegion.ts),
 * rendered inside CanvasOverlay's SVG (viewBox = project canvas px).
 *
 * - The region's outline is drawn; drag inside it to move, drag the 8 handles
 *   to resize (Shift keeps the aspect ratio, Alt resizes from the centre).
 * - Draw mode (on right after "Blur region" is clicked, or via "Draw on
 *   preview" in the inspector): drag anywhere on the picture to draw the box.
 *
 * Values are the mask's center/size in canvas fractions and are written with
 * setAnimatable, so a keyframed region gets a key at the playhead.
 */
import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import type { VisualLayer } from '@core/composition/resolve'
import { getAnimatable, setAnimatable } from '@core/composition/canvasEdit'
import { maskOutlineSvg } from '@core/mask/shapes'
import { clampRegion, regionFromCorners, type RegionRect } from '@core/timeline/blurRegion'
import type { VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'

/** Which blur region (if any) is waiting for a box to be drawn on the preview. */
export const useBlurDraw = create<{ clipId: string | null; set(id: string | null): void }>()((set) => ({
  clipId: null,
  set: (clipId) => set({ clipId })
}))

const PATHS = ['visual.mask.centerX', 'visual.mask.centerY', 'visual.mask.width', 'visual.mask.height'] as const

type Gesture =
  | { kind: 'draw'; key: string; x0: number; y0: number }
  | { kind: 'move'; key: string; x0: number; y0: number; r: RegionRect }
  | { kind: 'resize'; key: string; hx: number; hy: number; r: RegionRect }

let seq = 0

function localOf(id: string): { clip: VisualClip; local: number } | null {
  const st = editorStore.getState()
  const c = st.project.clips[id] as VisualClip | undefined
  if (!c) return null
  return { clip: c, local: Math.max(0, Math.min(c.duration - 1, st.playhead - c.start)) }
}

function writeRegion(id: string, label: string, key: string, r: RegionRect) {
  const st = editorStore.getState()
  const v = clampRegion(r)
  st.apply(
    label,
    (p) => {
      const c = p.clips[id] as VisualClip | undefined
      if (!c) return
      const local = Math.max(0, Math.min(c.duration - 1, st.playhead - c.start))
      setAnimatable(c, PATHS[0], v.centerX, local)
      setAnimatable(c, PATHS[1], v.centerY, local)
      setAnimatable(c, PATHS[2], v.width, local)
      setAnimatable(c, PATHS[3], v.height, local)
    },
    { mergeKey: key }
  )
}

const HANDLES = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0]
] as const
const CURSOR: Record<string, string> = { '-1,-1': 'nwse-resize', '1,1': 'nwse-resize', '1,-1': 'nesw-resize', '-1,1': 'nesw-resize', '0,-1': 'ns-resize', '0,1': 'ns-resize', '-1,0': 'ew-resize', '1,0': 'ew-resize' }

interface Props {
  layer: VisualLayer
  px: number
  width: number
  height: number
  toCanvas(e: { clientX: number; clientY: number }): { x: number; y: number }
  editable: boolean
}

export function BlurRegionOverlay({ layer, px, width: W, height: H, toCanvas, editable }: Props) {
  const drawId = useBlurDraw((s) => s.clipId)
  const setDraw = useBlurDraw((s) => s.set)
  const g = useRef<Gesture | null>(null)
  const drawing = editable && drawId === layer.clipId
  const m = layer.mask
  const r: RegionRect = { centerX: m.centerX, centerY: m.centerY, width: m.width, height: m.height }

  useEffect(() => {
    if (!drawing) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        setDraw(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [drawing, setDraw])

  const frac = (e: { clientX: number; clientY: number }) => {
    const p = toCanvas(e)
    return { x: p.x / W, y: p.y / H }
  }

  const start = (e: React.PointerEvent, gesture: Gesture) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    g.current = gesture
  }

  const current = (): RegionRect => {
    const o = localOf(layer.clipId)
    if (!o) return r
    return {
      centerX: getAnimatable(o.clip, PATHS[0], o.local),
      centerY: getAnimatable(o.clip, PATHS[1], o.local),
      width: getAnimatable(o.clip, PATHS[2], o.local),
      height: getAnimatable(o.clip, PATHS[3], o.local)
    }
  }

  const onMove = (e: React.PointerEvent) => {
    const s = g.current
    if (!s) return
    e.stopPropagation()
    const p = frac(e)
    if (s.kind === 'draw') {
      if (Math.abs(p.x - s.x0) * W < 3 && Math.abs(p.y - s.y0) * H < 3) return
      writeRegion(layer.clipId, 'Draw blur region', s.key, regionFromCorners(s.x0, s.y0, p.x, p.y))
    } else if (s.kind === 'move') {
      writeRegion(layer.clipId, 'Move blur region', s.key, { ...s.r, centerX: s.r.centerX + p.x - s.x0, centerY: s.r.centerY + p.y - s.y0 })
    } else {
      const { r: b, hx, hy } = s
      const fromCenter = e.altKey
      let w = b.width
      let h = b.height
      let cx = b.centerX
      let cy = b.centerY
      if (hx !== 0) {
        const fixed = b.centerX - (hx * b.width) / 2
        w = fromCenter ? Math.abs(p.x - b.centerX) * 2 : Math.abs(p.x - fixed)
        if (!fromCenter) cx = (fixed + p.x) / 2
      }
      if (hy !== 0) {
        const fixed = b.centerY - (hy * b.height) / 2
        h = fromCenter ? Math.abs(p.y - b.centerY) * 2 : Math.abs(p.y - fixed)
        if (!fromCenter) cy = (fixed + p.y) / 2
      }
      if (e.shiftKey && hx !== 0 && hy !== 0 && b.width > 0 && b.height > 0) {
        const k = Math.max(w / b.width, h / b.height)
        w = b.width * k
        h = b.height * k
        if (!fromCenter) {
          cx = b.centerX - (hx * b.width) / 2 + (hx * w) / 2
          cy = b.centerY - (hy * b.height) / 2 + (hy * h) / 2
        }
      }
      writeRegion(layer.clipId, 'Resize blur region', s.key, { centerX: cx, centerY: cy, width: w, height: h })
    }
  }

  const onUp = (e: React.PointerEvent) => {
    const s = g.current
    g.current = null
    e.stopPropagation()
    if (s?.kind === 'draw') setDraw(null)
  }

  const x0 = (r.centerX - r.width / 2) * W
  const y0 = (r.centerY - r.height / 2) * H
  const bw = r.width * W
  const bh = r.height * H
  const hs = 8 * px
  const outline = maskOutlineSvg(layer.box, m)
  const common = { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp }

  return (
    <g className="blur-region" data-testid="blur-region-overlay" data-clip-id={layer.clipId}>
      <path className="blur-region__outline" d={outline} strokeWidth={1.5 * px} strokeDasharray={`${6 * px} ${4 * px}`} />
      {editable && !drawing && (
        <>
          <rect
            className="blur-region__body"
            data-testid="blur-region-body"
            x={x0}
            y={y0}
            width={bw}
            height={bh}
            onPointerDown={(e) => {
              const p = frac(e)
              start(e, { kind: 'move', key: `blur-move-${++seq}`, x0: p.x, y0: p.y, r: current() })
            }}
            {...common}
          >
            <title>Drag to move the blurred area</title>
          </rect>
          {HANDLES.map(([hx, hy]) => {
            const cx = (r.centerX + (hx * r.width) / 2) * W
            const cy = (r.centerY + (hy * r.height) / 2) * H
            return (
              <rect
                key={`${hx},${hy}`}
                className="canvas-overlay__handle"
                data-handle={`blur:${hx},${hy}`}
                x={cx - hs / 2}
                y={cy - hs / 2}
                width={hs}
                height={hs}
                strokeWidth={1.2 * px}
                style={{ cursor: CURSOR[`${hx},${hy}`] }}
                onPointerDown={(e) => start(e, { kind: 'resize', key: `blur-resize-${++seq}`, hx, hy, r: current() })}
                {...common}
              />
            )
          })}
        </>
      )}
      {drawing && (
        <>
          <rect
            className="blur-region__draw"
            data-testid="blur-region-draw"
            x={0}
            y={0}
            width={W}
            height={H}
            onPointerDown={(e) => {
              const p = frac(e)
              start(e, { kind: 'draw', key: `blur-draw-${++seq}`, x0: p.x, y0: p.y })
            }}
            {...common}
          />
          <text className="blur-region__hint" x={W / 2} y={28 * px} fontSize={14 * px} textAnchor="middle">
            Drag over the area to blur · Esc to keep the current box
          </text>
        </>
      )}
    </g>
  )
}
