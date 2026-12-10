/**
 * Direct manipulation on the preview canvas: click to select a layer (Shift
 * adds), drag to move with snapping guides, 8 resize handles (corners keep the
 * aspect ratio when it's locked; Shift toggles; Alt/Option scales from the
 * centre), a rotate handle (Shift snaps to 15°), and crop mode (double-click a
 * video/image, or the Crop button in properties; Enter/Esc to finish).
 *
 * Coordinates: the SVG's viewBox is the project canvas (px), so layer boxes
 * from resolveFrame are drawn as-is; handle sizes are divided by the view scale
 * to stay constant on screen. All maths lives in core/composition/canvasEdit.ts.
 */
import { guideSnapTargets } from '@core/composition/guides'
import { useEffect, useMemo, useRef, useState } from 'react'
import { resolveFrame, type LayerBox, type VisualLayer } from '@core/composition/resolve'
import { canvasToLocal, hitTestLayers, layerCorners, localToCanvas, type Pt } from '@core/composition/geometry'
import {
  cropDrag,
  getAnimatable,
  resizeBox,
  rotateAngle,
  setAnimatable,
  snapMove,
  snapTargets,
  uncroppedBox,
  type Guide,
  type Handle
} from '@core/composition/canvasEdit'
import type { Crop, Project, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { measureText } from './textLayout'
import { usePreviewSettings } from './previewSettings'
import { create } from 'zustand'
import { MaskOverlay } from '../mask/MaskOverlay'
import { usePenMode } from '../mask/penMode'
import { BlurRegionOverlay, useBlurDraw } from '../mask/BlurRegionOverlay'
import { isBlurRegion } from '@core/timeline/blurRegion'
import { openContextMenu } from '../../ui/ContextMenu'
import { canvasMenu } from './canvasMenu'
import { KeyPickerLayer } from './KeyPicker'
import { useMaskEdit } from '../mask/maskEditMode'
import { InlineTextEditor, useInlineTextEdit } from '../text/InlineTextEditor'
import { useSafeArea } from '../text/safeAreaPref'
import { SAFE_AREAS, captionPositionsLinked, propagateCaptionMove } from '@core/text/captionTools'
import { getTrack } from '@core/model/queries'
import { safeZone } from '@core/composition/safeZones'
import { lockedCropAspect } from './cropRatio'
import { MotionPathOverlay } from './MotionPathOverlay'

/** Which clip (if any) is in on-canvas crop mode; shared with the properties panel's Crop button. */
export const useCropMode = create<{ clipId: string | null; set(id: string | null): void }>()((set) => ({
  clipId: null,
  set: (clipId) => set({ clipId })
}))

const HANDLES: Handle[] = [
  { hx: -1, hy: -1 },
  { hx: 0, hy: -1 },
  { hx: 1, hy: -1 },
  { hx: 1, hy: 0 },
  { hx: 1, hy: 1 },
  { hx: 0, hy: 1 },
  { hx: -1, hy: 1 },
  { hx: -1, hy: 0 }
]

const CURSORS: Record<string, string> = {
  '-1,-1': 'nwse-resize',
  '1,1': 'nwse-resize',
  '1,-1': 'nesw-resize',
  '-1,1': 'nesw-resize',
  '0,-1': 'ns-resize',
  '0,1': 'ns-resize',
  '-1,0': 'ew-resize',
  '1,0': 'ew-resize'
}

/** Rotate the base cursor with the layer so handles stay intuitive. */
function cursorFor(h: Handle, rotation: number): string {
  const names = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']
  const base = names.indexOf(CURSORS[`${h.hx},${h.hy}`])
  const step = Math.round((((rotation % 180) + 180) % 180) / 45)
  return names[(base + step) % 4]
}

type Gesture =
  | { kind: 'move'; start: Pt; key: string; primary: LayerBox; items: { id: string; x: number; y: number; local: number }[]; exclude: Set<string> }
  | { kind: 'resize'; key: string; id: string; local: number; box: LayerBox; handle: Handle; sx: number; sy: number; x: number; y: number; lock: boolean }
  | { kind: 'rotate'; key: string; id: string; local: number; box: LayerBox; start: Pt; rot: number }
  /** Text side handles: change the wrap width (TX-011), the glyphs keep their size. */
  | { kind: 'wrap'; key: string; id: string; box: LayerBox; scaleX: number }
  | {
      kind: 'crop'
      key: string
      id: string
      local: number
      box: LayerBox
      handle: Handle
      crop: Crop
      sx: number
      sy: number
      x: number
      y: number
      layer: VisualLayer
    }

let gestureSeq = 0

/** Add the project's guides (when shown) to the snap targets. */
function withGuides(t: { xs: number[]; ys: number[] }, settings: Project['settings']): { xs: number[]; ys: number[] } {
  if (usePreviewSettings.getState().showGuides === false || !settings.guides?.length) return t
  const g = guideSnapTargets(settings)
  return { xs: [...t.xs, ...g.xs], ys: [...t.ys, ...g.ys] }
}

function localTime(project: Project, id: string, t: number): number {
  const c = project.clips[id]
  return c ? Math.max(0, Math.min(c.duration - 1, t - c.start)) : 0
}

export function CanvasOverlay({ width, height, viewScale }: { width: number; height: number; viewScale: number }) {
  const project = useEditor((s) => s.project)
  const playhead = useEditor((s) => s.playhead)
  const selection = useEditor((s) => s.selection.clipIds)
  const { snapping, showSafeAreas, showGrid, safeZone: zoneId } = usePreviewSettings()
  const zone = safeZone(zoneId)
  const cropId = useCropMode((s) => s.clipId)
  const setCrop = useCropMode((s) => s.set)
  const svgRef = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const [guides, setGuides] = useState<Guide[]>([])
  const W = project.settings.width
  const H = project.settings.height
  const frame = useMemo(() => resolveFrame(project, playhead, { measureText }), [project, playhead])
  const lockedTracks = useMemo(() => new Set(project.tracks.filter((t) => t.locked).map((t) => t.id)), [project.tracks])
  // Adjustment layers cover the canvas and have no handles (edit them in the inspector).
  const selected = frame.layers.filter((l) => selection.includes(l.clipId) && l.type !== 'adjustment')
  const single = selected.length === 1 ? selected[0] : null
  // A selected blur region (an adjustment layer) gets its own box editor.
  const region = selection.length === 1 && isBlurRegion(project.clips[selection[0]]) ? (frame.layers.find((l) => l.clipId === selection[0]) ?? null) : null
  const drawId = useBlurDraw((s) => s.clipId)
  const setDraw = useBlurDraw((s) => s.set)
  useEffect(() => {
    if (drawId && (selection.length !== 1 || selection[0] !== drawId || !project.clips[drawId])) setDraw(null)
  }, [drawId, selection, project.clips, setDraw])
  const px = 1 / Math.max(0.01, viewScale) // one screen px in canvas units

  const penId = usePenMode((s) => s.clipId)
  const setPen = usePenMode((s) => s.set)
  useEffect(() => {
    const c = penId ? project.clips[penId] : null
    if (penId && (!selection.includes(penId) || !c || !('visual' in c) || c.visual.mask.shape !== 'pen')) setPen(null)
  }, [penId, selection, project.clips, setPen])
  const inPen = !!single && penId === single.clipId
  const maskEditId = useMaskEdit((s) => s.clipId)
  const setMaskEdit = useMaskEdit((s) => s.set)
  useEffect(() => {
    const c = maskEditId ? project.clips[maskEditId] : null
    if (maskEditId && (!selection.includes(maskEditId) || !c || !('visual' in c) || c.visual.mask.shape === 'none')) setMaskEdit(null)
  }, [maskEditId, selection, project.clips, setMaskEdit])
  const inMaskEdit = !!single && maskEditId === single.clipId
  const editingTextId = useInlineTextEdit((s) => s.clipId)
  const startTextEdit = useInlineTextEdit((s) => s.start)
  const stopTextEdit = useInlineTextEdit((s) => s.stop)
  const editingLayer = editingTextId ? (frame.layers.find((l) => l.clipId === editingTextId && l.type === 'text') ?? null) : null
  useEffect(() => {
    // Stop editing when the clip is gone, deselected or not under the playhead any more.
    if (editingTextId && (!selection.includes(editingTextId) || !editingLayer)) stopTextEdit()
  }, [editingTextId, selection, editingLayer, stopTextEdit])
  const safeAreaId = useSafeArea((s) => s.id)
  const safeArea = SAFE_AREAS.find((a) => a.id === safeAreaId && a.id !== 'none')

  // Leave crop mode when its clip is deselected or gone.
  useEffect(() => {
    if (cropId && (!selection.includes(cropId) || !project.clips[cropId])) setCrop(null)
  }, [cropId, selection, project.clips, setCrop])
  useEffect(() => {
    if (!cropId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        setCrop(null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [cropId, setCrop])

  const toCanvas = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }
  }

  const clipOf = (id: string) => editorStore.getState().project.clips[id] as VisualClip | undefined

  const beginMove = (e: React.PointerEvent, hit: VisualLayer, ids: string[]) => {
    const p = editorStore.getState().project
    const items = ids
      .filter((id) => p.clips[id] && p.clips[id].type !== 'audio' && !lockedTracks.has(p.clips[id].trackId))
      .map((id) => {
        const c = p.clips[id] as VisualClip
        const local = localTime(p, id, playhead)
        return { id, local, x: getAnimatable(c, 'visual.transform.x', local), y: getAnimatable(c, 'visual.transform.y', local) }
      })
    if (!items.length) return
    gesture.current = { kind: 'move', start: toCanvas(e), key: `canvas-move-${++gestureSeq}`, primary: hit.box, items, exclude: new Set(ids) }
  }

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const p = toCanvas(e)
    const st = editorStore.getState()
    const hit = hitTestLayers(frame, p, (l) => lockedTracks.has(l.trackId))
    if (!hit) {
      if (cropId) setCrop(null)
      st.clearSelection()
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    let ids = st.selection.clipIds
    if (e.shiftKey) {
      st.select([hit.clipId], { additive: true })
      ids = editorStore.getState().selection.clipIds
    } else if (!ids.includes(hit.clipId)) {
      st.select([hit.clipId])
      ids = editorStore.getState().selection.clipIds
    }
    if (cropId && cropId !== hit.clipId) setCrop(null)
    if (ids.includes(hit.clipId)) beginMove(e, hit, ids)
  }

  const onHandleDown = (e: React.PointerEvent, h: Handle) => {
    if (!single || e.button !== 0) return
    e.stopPropagation()
    svgRef.current?.setPointerCapture(e.pointerId)
    const c = clipOf(single.clipId)
    if (!c) return
    const local = localTime(editorStore.getState().project, c.id, playhead)
    if (c.type === 'text' && h.hy === 0 && h.hx !== 0 && cropId !== c.id) {
      gesture.current = { kind: 'wrap', key: `canvas-wrap-${++gestureSeq}`, id: c.id, box: single.box, scaleX: Math.max(0.001, Math.abs(getAnimatable(c, 'visual.transform.scaleX', local))) }
      return
    }
    const common = {
      key: `canvas-${cropId ? 'crop' : 'resize'}-${++gestureSeq}`,
      id: c.id,
      local,
      box: single.box,
      handle: h,
      sx: getAnimatable(c, 'visual.transform.scaleX', local),
      sy: getAnimatable(c, 'visual.transform.scaleY', local),
      x: getAnimatable(c, 'visual.transform.x', local),
      y: getAnimatable(c, 'visual.transform.y', local)
    }
    if (cropId === c.id) gesture.current = { kind: 'crop', ...common, crop: { ...single.crop }, layer: single }
    else gesture.current = { kind: 'resize', ...common, lock: c.visual.transform.lockAspect }
  }

  const onRotateDown = (e: React.PointerEvent) => {
    if (!single || e.button !== 0) return
    e.stopPropagation()
    svgRef.current?.setPointerCapture(e.pointerId)
    const c = clipOf(single.clipId)
    if (!c) return
    const local = localTime(editorStore.getState().project, c.id, playhead)
    gesture.current = { kind: 'rotate', key: `canvas-rotate-${++gestureSeq}`, id: c.id, local, box: single.box, start: toCanvas(e), rot: getAnimatable(c, 'visual.transform.rotation', local) }
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current
    if (!g) return
    const p = toCanvas(e)
    const st = editorStore.getState()
    if (g.kind === 'move') {
      // ⌥ or ⌘ held: no snapping (KB-035). Player guides attract too (KB-034).
      const targets = snapping && !e.altKey && !e.metaKey && !e.ctrlKey ? withGuides(snapTargets(frame, g.exclude), editorStore.getState().project.settings) : null
      const m = snapMove(g.primary, p.x - g.start.x, p.y - g.start.y, targets, 6 * px)
      setGuides(m.guides)
      st.apply(
        g.items.length > 1 ? 'Move layers' : 'Move layer',
        (d) => {
          const linkedDone = new Set<string>()
          for (const it of g.items) {
            const c = d.clips[it.id] as VisualClip
            // Captions on a linked subtitle track move together (TX-055): move one, shift the rest by the same step.
            const linked = c.type === 'text' && captionPositionsLinked(getTrack(d, c.trackId))
            if (linked && linkedDone.has(c.trackId)) continue
            const bx = getAnimatable(c, 'visual.transform.x', it.local)
            const by = getAnimatable(c, 'visual.transform.y', it.local)
            setAnimatable(c, 'visual.transform.x', it.x + m.dx / W, it.local)
            setAnimatable(c, 'visual.transform.y', it.y + m.dy / H, it.local)
            if (linked) {
              linkedDone.add(c.trackId)
              propagateCaptionMove(d, c.id, it.x + m.dx / W - bx, it.y + m.dy / H - by)
            }
          }
        },
        { mergeKey: g.key }
      )
    } else if (g.kind === 'resize') {
      const corner = g.handle.hx !== 0 && g.handle.hy !== 0
      const r = resizeBox({ box: g.box, handle: g.handle, pointer: p, proportional: corner ? g.lock !== e.shiftKey : e.shiftKey, fromCenter: e.altKey })
      st.apply(
        'Resize layer',
        (d) => {
          const c = d.clips[g.id] as VisualClip
          setAnimatable(c, 'visual.transform.scaleX', Math.max(0.001, g.sx * r.kx), g.local)
          setAnimatable(c, 'visual.transform.scaleY', Math.max(0.001, g.sy * r.ky), g.local)
          setAnimatable(c, 'visual.transform.x', g.x + r.dcx / W, g.local)
          setAnimatable(c, 'visual.transform.y', g.y + r.dcy / H, g.local)
        },
        { mergeKey: g.key }
      )
    } else if (g.kind === 'wrap') {
      // Symmetric around the centre: the dragged edge follows the pointer, the text re-wraps at the same size.
      const local = canvasToLocal(g.box, p)
      const width = Math.max(8, Math.abs(local.x) * 2)
      const wrap = Math.max(0.02, Math.min(4, width / g.scaleX / W))
      st.apply(
        'Text box width',
        (d) => {
          const c = d.clips[g.id]
          if (c?.type === 'text') c.text.wrapWidth = wrap
        },
        { mergeKey: g.key }
      )
    } else if (g.kind === 'rotate') {
      const rot = rotateAngle(g.box, g.rot, g.start, p, e.shiftKey ? 15 : null)
      st.apply('Rotate layer', (d) => setAnimatable(d.clips[g.id] as VisualClip, 'visual.transform.rotation', rot, g.local), { mergeKey: g.key })
    } else if (g.kind === 'crop') {
      const c = clipOf(g.id)
      if (!c) return
      const r = cropDrag({
        box: g.box,
        crop: g.crop,
        srcW: g.layer.sourceWidth,
        srcH: g.layer.sourceHeight,
        fit: c.visual.fit,
        canvasW: W,
        canvasH: H,
        scaleX: g.sx,
        scaleY: g.sy,
        handle: g.handle,
        pointer: p,
        aspect: lockedCropAspect(g.id)
      })
      st.apply(
        'Crop',
        (d) => {
          const dc = d.clips[g.id] as VisualClip
          for (const side of ['left', 'top', 'right', 'bottom'] as const) setAnimatable(dc, `visual.crop.${side}`, r.crop[side], g.local)
          setAnimatable(dc, 'visual.transform.scaleX', r.scaleX, g.local)
          setAnimatable(dc, 'visual.transform.scaleY', r.scaleY, g.local)
          setAnimatable(dc, 'visual.transform.x', g.x + r.dcx / W, g.local)
          setAnimatable(dc, 'visual.transform.y', g.y + r.dcy / H, g.local)
        },
        { mergeKey: g.key }
      )
    }
  }

  const endGesture = () => {
    gesture.current = null
    setGuides([])
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const hit = hitTestLayers(frame, toCanvas(e), (l) => lockedTracks.has(l.trackId))
    if (hit && hit.type === 'text') {
      editorStore.getState().select([hit.clipId], { expandGroups: false })
      setCrop(null)
      startTextEdit(hit.clipId)
      return
    }
    if (hit && (hit.type === 'video' || hit.type === 'image')) {
      editorStore.getState().select([hit.clipId], { expandGroups: false })
      setCrop(cropId === hit.clipId ? null : hit.clipId)
    }
  }

  /** Right-click: select the layer under the pointer (keeping a selection it is part of) and show the canvas menu. */
  const onContextMenu = (e: React.MouseEvent) => {
    const st = editorStore.getState()
    const hit = hitTestLayers(frame, toCanvas(e), (l) => lockedTracks.has(l.trackId))
    if (hit && !st.selection.clipIds.includes(hit.clipId)) st.select([hit.clipId])
    const s2 = editorStore.getState()
    openContextMenu(e, canvasMenu.items({ clipId: hit?.clipId ?? null, ids: s2.selection.clipIds, project: s2.project }))
  }

  const poly = (box: LayerBox) =>
    layerCorners(box)
      .map((c) => `${c.x},${c.y}`)
      .join(' ')

  const hs = 7 * px // handle size
  const inCrop = !!single && cropId === single.clipId
  const editable = !!single && !lockedTracks.has(single.trackId)
  const rotHandle = single ? localToCanvas(single.box, { x: 0, y: -single.box.height / 2 - 26 * px }) : null
  const rotBase = single ? localToCanvas(single.box, { x: 0, y: -single.box.height / 2 }) : null

  return (
    <svg
      ref={svgRef}
      className="canvas-overlay"
      viewBox={`0 0 ${W} ${H}`}
      width={width}
      height={height}
      data-testid="canvas-overlay"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      {showGrid && (
        <g className="canvas-overlay__grid" strokeWidth={px}>
          {[1, 2].map((i) => (
            <g key={i}>
              <line x1={(W * i) / 3} y1={0} x2={(W * i) / 3} y2={H} />
              <line x1={0} y1={(H * i) / 3} x2={W} y2={(H * i) / 3} />
            </g>
          ))}
        </g>
      )}
      {showSafeAreas && !zone.covered.length && (
        <g className="canvas-overlay__safe" strokeWidth={px}>
          <rect x={W * 0.05} y={H * 0.05} width={W * 0.9} height={H * 0.9} />
          <rect x={W * 0.1} y={H * 0.1} width={W * 0.8} height={H * 0.8} strokeDasharray={`${4 * px} ${4 * px}`} />
        </g>
      )}
      {safeArea && (
        <g className="canvas-overlay__safe canvas-overlay__platform-safe" strokeWidth={1.5 * px} data-testid="platform-safe-area">
          <rect x={W * safeArea.left} y={H * safeArea.top} width={W * (1 - safeArea.left - safeArea.right)} height={H * (1 - safeArea.top - safeArea.bottom)} strokeDasharray={`${8 * px} ${5 * px}`} />
        </g>
      )}
      {showSafeAreas && zone.covered.length > 0 && (
        <g data-testid={`safe-zone-${zone.id}`} pointerEvents="none">
          {zone.covered.map((r) => (
            <g key={r.label}>
              <rect className="canvas-overlay__zone" data-zone={r.label} x={r.x * W} y={r.y * H} width={r.w * W} height={r.h * H} strokeWidth={px} />
              <text className="canvas-overlay__zone-label" x={(r.x + 0.01) * W} y={(r.y + 0.01) * H + 12 * px} fontSize={11 * px}>
                {r.label}
              </text>
            </g>
          ))}
        </g>
      )}
      {guides.map((g, i) =>
        g.axis === 'x' ? (
          <line key={i} className="canvas-overlay__guide" x1={g.pos} y1={0} x2={g.pos} y2={H} strokeWidth={px} />
        ) : (
          <line key={i} className="canvas-overlay__guide" x1={0} y1={g.pos} x2={W} y2={g.pos} strokeWidth={px} />
        )
      )}
      {selected.map((l) => (
        <polygon key={l.clipId} className="canvas-overlay__box" points={poly(l.box)} strokeWidth={1.5 * px} data-clip-id={l.clipId} />
      ))}
      {single && inCrop && (
        <polygon className="canvas-overlay__crop-ghost" points={poly(uncroppedBox(single.box, single.crop))} strokeWidth={px} strokeDasharray={`${5 * px} ${4 * px}`} />
      )}
      {region && (
        <BlurRegionOverlay layer={region} px={px} toCanvas={toCanvas} width={W} height={H} editable={!lockedTracks.has(region.trackId)} />
      )}
      {single && !inCrop && !inPen && !inMaskEdit && project.clips[single.clipId] && (
        <MotionPathOverlay clip={project.clips[single.clipId]} width={W} height={H} px={px} toCanvas={toCanvas} editable={editable} />
      )}
      {single && !inCrop && <MaskOverlay layer={single} px={px} toCanvas={toCanvas} width={W} height={H} editable={editable} />}
      {single && editable && !inPen && !inMaskEdit && (
        <g>
          {!inCrop && rotHandle && rotBase && (
            <>
              <line className="canvas-overlay__rot-line" x1={rotBase.x} y1={rotBase.y} x2={rotHandle.x} y2={rotHandle.y} strokeWidth={px} />
              <circle
                className="canvas-overlay__rot"
                cx={rotHandle.x}
                cy={rotHandle.y}
                r={5.5 * px}
                strokeWidth={1.5 * px}
                onPointerDown={onRotateDown}
                data-handle="rotate"
              >
                <title>Rotate (Shift snaps to 15°)</title>
              </circle>
            </>
          )}
          {HANDLES.map((h) => {
            const c = localToCanvas(single.box, { x: (h.hx * single.box.width) / 2, y: (h.hy * single.box.height) / 2 })
            return (
              <rect
                key={`${h.hx},${h.hy}`}
                className={inCrop ? 'canvas-overlay__handle canvas-overlay__handle--crop' : 'canvas-overlay__handle'}
                x={c.x - hs / 2}
                y={c.y - hs / 2}
                width={hs}
                height={hs}
                strokeWidth={1.2 * px}
                transform={`rotate(${single.box.rotation} ${c.x} ${c.y})`}
                style={{ cursor: cursorFor(h, single.box.rotation) }}
                onPointerDown={(e) => onHandleDown(e, h)}
                data-handle={`${h.hx},${h.hy}`}
              />
            )
          })}
        </g>
      )}
      {editingLayer && <InlineTextEditor key={editingLayer.clipId} layer={editingLayer} canvasHeight={H} />}
      <KeyPickerLayer width={W} height={H} toCanvas={toCanvas} />
    </svg>
  )
}
