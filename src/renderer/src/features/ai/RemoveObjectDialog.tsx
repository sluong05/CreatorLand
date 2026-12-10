/**
 * Remove object (PH-011 photos, AI-030 a fixed area of a video): the clip's
 * frame at the playhead, a brush to paint over what should go, then one AI
 * job (LaMa) that fills the painted area in and swaps the clip's media in
 * one undoable step. On video the same area is filled on every frame (logos,
 * watermarks, a fixed object).
 */
import { Eraser, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { exportSourcePath } from '@core/model/mediaPaths'
import { clamp } from '@core/model/time'
import { sourceTimeAt } from '@core/composition/resolve'
import type { Id } from '@core/model/types'
import type { InpaintStroke } from '@shared/ai'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { refreshStatus, removeObject, useAi } from './aiActions'

const useRemoveObjectDialog = create<{ clipId: Id | null }>()(() => ({ clipId: null }))

/** Open the brush dialog for the selected photo / video clip. */
export function openRemoveObject(clipId?: Id): void {
  const st = editorStore.getState()
  const id =
    clipId ??
    st.selection.clipIds.find((i) => {
      const c = st.project.clips[i]
      return c?.type === 'video' || c?.type === 'image'
    })
  if (!id) {
    toast('Select a video or photo clip to remove an object from it', 'info')
    return
  }
  void refreshStatus()
  useRemoveObjectDialog.setState({ clipId: id })
}

const BRUSH_DEFAULT = 0.04

export function RemoveObjectDialog() {
  const clipId = useRemoveObjectDialog((s) => s.clipId)
  const clip = useEditor((s) => (clipId ? s.project.clips[clipId] : undefined))
  const media = useEditor((s) => (clip && 'mediaId' in clip ? s.project.media[clip.mediaId] : undefined))
  const ready = useAi((s) => !!s.status?.models.some((m) => m.id === 'lama-inpaint' && m.installed))
  const [img, setImg] = useState<string | null>(null)
  const [strokes, setStrokes] = useState<InpaintStroke[]>([])
  const [drawing, setDrawing] = useState<InpaintStroke | null>(null)
  const [brush, setBrush] = useState(BRUSH_DEFAULT)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const stage = useRef<HTMLDivElement>(null)

  const close = () => {
    useRemoveObjectDialog.setState({ clipId: null })
    setImg(null)
    setStrokes([])
    setDrawing(null)
  }

  useEffect(() => {
    if (!clip || !media || (clip.type !== 'video' && clip.type !== 'image')) return
    const st = editorStore.getState()
    const sec = clip.type === 'video' ? sourceTimeAt(clip, clamp(st.playhead, clip.start, clip.start + clip.duration - 1), media) / 1e6 : 0
    let alive = true
    void api.tracking.frame(exportSourcePath(media), sec).then((r) => {
      if (!alive) return
      if (r.ok) setImg(r.value)
      else toast(r.error, 'error')
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId])

  useEffect(() => {
    if (!clipId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        setStrokes((s) => s.slice(0, -1))
      }
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [clipId])

  if (!clipId || !clip || !media || (clip.type !== 'video' && clip.type !== 'image')) return null
  const rot = media.rotation === 90 || media.rotation === 270
  const dispW = (rot ? media.height : media.width) || 1920
  const dispH = (rot ? media.width : media.height) || 1080
  const short = Math.min(dispW, dispH)
  const video = clip.type === 'video'

  const toFrac = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }
  }
  const all = drawing ? [...strokes, drawing] : strokes
  const run = () => {
    const list = strokes
    close()
    void removeObject(clip.id, list)
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal tracking-dialog remove-object-dialog" role="dialog" aria-label="Remove object" data-testid="remove-object-dialog">
        <div className="modal__header">
          <h2>
            <Eraser size={15} /> Remove object: {clip.name}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={14} />
          </button>
        </div>
        <div className="followcam-dialog__options">
          <label>
            <span>Brush size</span>
            <input type="range" min={0.01} max={0.15} step={0.005} value={brush} aria-label="Brush size" data-testid="remove-object-brush" onChange={(e) => setBrush(Number(e.target.value))} />
          </label>
          <button type="button" className="btn" disabled={!strokes.length} data-testid="remove-object-undo" onClick={() => setStrokes((s) => s.slice(0, -1))}>
            <Undo2 size={13} /> Undo stroke
          </button>
          <button type="button" className="btn" disabled={!strokes.length} data-testid="remove-object-clear" onClick={() => setStrokes([])}>
            Clear
          </button>
        </div>
        <p className="library-note tracking-dialog__hint">
          {!ready
            ? 'Download “Remove object: LaMa inpainting” in the AI panel’s model list first.'
            : video
              ? 'Paint over what should disappear. The same area is filled in on every frame of the clip, so this suits logos, watermarks and things that stay put.'
              : 'Paint over what should disappear, a little beyond its edges and shadow. The area is filled in from its surroundings.'}
        </p>
        <div
          className="tracking-dialog__stage remove-object-dialog__stage"
          ref={stage}
          style={{ aspectRatio: `${dispW} / ${dispH}` }}
          data-testid="remove-object-stage"
          onPointerDown={(e) => {
            if (!img) return
            ;(e.target as Element).setPointerCapture?.(e.pointerId)
            const p = toFrac(e)
            setDrawing({ r: brush, pts: [p.x, p.y] })
          }}
          onPointerMove={(e) => {
            const p = toFrac(e)
            setHover(p)
            if (!drawing) return
            const n = drawing.pts.length
            // Skip points closer than a quarter brush to the last one (keeps strokes small).
            if (Math.hypot((p.x - drawing.pts[n - 2]) * dispW, (p.y - drawing.pts[n - 1]) * dispH) < (drawing.r * short) / 4) return
            setDrawing({ ...drawing, pts: [...drawing.pts, p.x, p.y] })
          }}
          onPointerUp={() => {
            if (drawing) setStrokes((s) => [...s, drawing].slice(-400))
            setDrawing(null)
          }}
          onPointerLeave={() => setHover(null)}
        >
          {img ? <img src={img} alt="" draggable={false} /> : <div className="tracking-dialog__loading">Loading frame…</div>}
          <svg viewBox={`0 0 ${dispW} ${dispH}`} preserveAspectRatio="none" className="tracking-dialog__overlay" data-testid="remove-object-mask" data-strokes={strokes.length}>
            {all.map((s, i) =>
              s.pts.length === 2 ? (
                <circle key={i} cx={s.pts[0] * dispW} cy={s.pts[1] * dispH} r={s.r * short} className="remove-object-dialog__paint" />
              ) : (
                <polyline
                  key={i}
                  points={Array.from({ length: s.pts.length / 2 }, (_, k) => `${s.pts[2 * k] * dispW},${s.pts[2 * k + 1] * dispH}`).join(' ')}
                  strokeWidth={2 * s.r * short}
                  className="remove-object-dialog__stroke"
                />
              )
            )}
            {hover && !drawing && <circle cx={hover.x * dispW} cy={hover.y * dispH} r={brush * short} className="remove-object-dialog__cursor" vectorEffect="non-scaling-stroke" />}
          </svg>
        </div>
        <div className="modal__footer">
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" disabled={!ready || !strokes.length} data-testid="remove-object-run" onClick={run}>
            Remove {video ? 'from every frame' : 'object'}
          </button>
        </div>
      </div>
    </div>
  )
}
