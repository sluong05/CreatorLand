/**
 * Motion tracking dialog: shows the clip's frame at the playhead, lets the
 * user drag a box around what to follow (a player, the ball), runs the
 * tracker in main (forward and backward through the clip) and stores the
 * result on the clip.
 */
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { exportSourcePath } from '@core/model/mediaPaths'
import { clamp } from '@core/model/time'
import { sourceTimeAt } from '@core/composition/resolve'
import { setClipTracking } from '@core/tracking/attach'
import type { Id, TrackSample, VideoClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'

const useTrackingDialog = create<{ clipId: Id | null }>()(() => ({ clipId: null }))

export function openTrackingDialog(clipId: Id): void {
  useTrackingDialog.setState({ clipId })
}

interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

function norm(r: Rect) {
  const x = Math.min(r.x0, r.x1)
  const y = Math.min(r.y0, r.y1)
  const w = Math.abs(r.x1 - r.x0)
  const h = Math.abs(r.y1 - r.y0)
  return { x: x + w / 2, y: y + h / 2, w, h }
}

export function TrackingDialog() {
  const clipId = useTrackingDialog((s) => s.clipId)
  const clip = useEditor((s) => (clipId ? s.project.clips[clipId] : undefined)) as VideoClip | undefined
  const media = useEditor((s) => (clip ? s.project.media[clip.mediaId] : undefined))
  const [img, setImg] = useState<string | null>(null)
  const [rect, setRect] = useState<Rect | null>(null)
  const [job, setJob] = useState<{ id: string; progress: number } | null>(null)
  const [samples, setSamples] = useState<TrackSample[]>([])
  const [pickSec, setPickSec] = useState(0)
  const stage = useRef<HTMLDivElement>(null)
  const drawing = useRef(false)
  // The IPC listener reads the latest values through a ref (it is subscribed once per dialog).
  const live = useRef({ jobId: null as string | null, rect: null as Rect | null, pickSec: 0, clipId: null as Id | null })
  live.current = { jobId: job?.id ?? null, rect, pickSec, clipId }

  const close = () => {
    if (job) void api.tracking.cancel(job.id)
    useTrackingDialog.setState({ clipId: null })
    setImg(null)
    setRect(null)
    setJob(null)
    setSamples([])
  }

  // Load the frame under the playhead (or the clip's first frame).
  useEffect(() => {
    if (!clip || !media) return
    const st = editorStore.getState()
    const t = clamp(st.playhead, clip.start, clip.start + clip.duration - 1)
    const sec = sourceTimeAt(clip, t, media) / 1e6
    setPickSec(sec)
    let live = true
    void api.tracking.frame(exportSourcePath(media), sec).then((r) => {
      if (!live) return
      if (r.ok) setImg(r.value)
      else toast(r.error, 'error')
    })
    // Show the existing track, if any.
    setSamples(clip.tracking?.samples ?? [])
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId])

  useEffect(() => {
    if (!clipId) return
    return api.tracking.onEvent((e) => {
      const L = live.current
      if (!L.jobId || e.id !== L.jobId) return
      if (e.state === 'running') {
        setJob({ id: e.id, progress: e.progress })
        setSamples((s) => [...s, ...e.samples])
        return
      }
      setJob(null)
      live.current.jobId = null
      if (e.state === 'done') {
        setSamples(e.samples)
        const r = L.rect && norm(L.rect)
        if (!L.clipId || !r) return
        const res = editorStore.getState().apply('Track motion', (p) =>
          setClipTracking(p, L.clipId!, { region: r, startTime: Math.round(L.pickSec * 1e6), samples: e.samples })
        )
        if (!res.ok) toast(res.error, 'error')
        else {
          const lost = e.samples.filter((s) => s.confidence < 0.4).length
          toast(lost > e.samples.length * 0.1 ? `Tracked ${e.samples.length} frames; the target was unclear in ${lost} of them` : `Tracked ${e.samples.length} frames`, 'info')
        }
      } else if (e.state === 'error') toast(e.error ?? 'Tracking failed', 'error')
    })
  }, [clipId])

  useEffect(() => {
    if (!clipId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clipId, job?.id])

  if (!clipId || !clip || !media) return null
  const dispW = media.rotation === 90 || media.rotation === 270 ? (media.height ?? 1920) : (media.width ?? 1920)
  const dispH = media.rotation === 90 || media.rotation === 270 ? (media.width ?? 1080) : (media.height ?? 1080)

  const toFrac = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }
  }
  const start = async () => {
    if (!rect) return
    const r = norm(rect)
    if (r.w < 0.01 || r.h < 0.01) {
      toast('Draw a bigger box around what to track', 'error')
      return
    }
    const span = clip.duration * clip.speed
    const res = await api.tracking.start(exportSourcePath(media), {
      fromSec: clip.sourceIn / 1e6,
      toSec: (clip.sourceIn + span) / 1e6,
      pickSec: clamp(pickSec, clip.sourceIn / 1e6, (clip.sourceIn + span) / 1e6),
      region: r,
      width: dispW,
      height: dispH,
      fps: media.fps || editorStore.getState().project.settings.fps
    })
    if (!res.ok) toast(res.error, 'error')
    else {
      setSamples([])
      live.current.jobId = res.value.id
      setJob({ id: res.value.id, progress: 0 })
    }
  }
  const nr = rect ? norm(rect) : null
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal tracking-dialog" role="dialog" aria-label="Motion tracking">
        <div className="modal__header">
          <h2>Motion tracking: {clip.name}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={14} />
          </button>
        </div>
        <p className="library-note tracking-dialog__hint">Drag a box around the person or object to follow. Smaller, high-contrast boxes track best.</p>
        <div
          className="tracking-dialog__stage"
          ref={stage}
          style={{ aspectRatio: `${dispW} / ${dispH}` }}
          data-testid="tracking-stage"
          onPointerDown={(e) => {
            if (job) return
            ;(e.target as Element).setPointerCapture?.(e.pointerId)
            drawing.current = true
            const p = toFrac(e)
            setRect({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return
            const p = toFrac(e)
            setRect((r) => (r ? { ...r, x1: p.x, y1: p.y } : r))
          }}
          onPointerUp={() => (drawing.current = false)}
        >
          {img ? <img src={img} alt="" draggable={false} /> : <div className="tracking-dialog__loading">Loading frame…</div>}
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="tracking-dialog__overlay">
            {samples.length > 1 && (
              <polyline
                points={samples.map((s) => `${s.x},${s.y}`).join(' ')}
                className="tracking-dialog__path"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {nr && <rect x={nr.x - nr.w / 2} y={nr.y - nr.h / 2} width={nr.w} height={nr.h} className="tracking-dialog__box" vectorEffect="non-scaling-stroke" />}
          </svg>
        </div>
        {job && (
          <div className="tracking-dialog__progress" role="progressbar" aria-valuenow={Math.round(job.progress * 100)}>
            <div style={{ width: `${job.progress * 100}%` }} />
          </div>
        )}
        <div className="modal__footer">
          {job ? (
            <button type="button" className="btn" onClick={() => void api.tracking.cancel(job.id)}>
              Stop
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={close}>
                {samples.length ? 'Done' : 'Cancel'}
              </button>
              <button type="button" className="btn btn--primary" disabled={!rect} onClick={() => void start()}>
                {clip.tracking ? 'Track again' : 'Start tracking'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
