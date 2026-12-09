/**
 * One-click follow-cam: shows the clip's frame at the playhead, the user
 * clicks a player, and the app tracks that player through the clip (person
 * tracker in main) and turns the track into a smooth camera path for a
 * vertical (or any) canvas, in one undoable step.
 *
 * "Fix from here" mode: the user clicks the player again part-way through
 * (e.g. after the camera latched onto someone else); only the track from
 * that frame on is redone.
 */
import { Crosshair, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { exportSourcePath } from '@core/model/mediaPaths'
import { ASPECT_PRESETS } from '@core/model/factories'
import { clamp } from '@core/model/time'
import { sourceTimeAt } from '@core/composition/resolve'
import { setClipTracking } from '@core/tracking/attach'
import { DEFAULT_FOLLOW_CAM, FOLLOW_ZOOM_MAX, FOLLOW_ZOOM_MIN, mergeTrackFrom, refreshFollowCam } from '@core/ai/followCam'
import type { AspectPreset, Clip, FollowCam, Id, Project, TrackSample, VideoClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'

type Format = Exclude<AspectPreset, 'custom'> | 'keep'

const useFollowDialog = create<{ clipId: Id | null; fix: boolean }>()(() => ({ clipId: null, fix: false }))

const PREFS_KEY = 'creatorland.followCam.v1'

function loadPrefs(): FollowCam {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<FollowCam> | null
    return { ...DEFAULT_FOLLOW_CAM, ...(v ?? {}) }
  } catch {
    return { ...DEFAULT_FOLLOW_CAM }
  }
}

/** The clip the follow-cam acts on: the selected video clip, else the top visible video clip under the playhead. */
export function followCamTarget(p: Project = editorStore.getState().project): VideoClip | null {
  const st = editorStore.getState()
  const sel = st.selection.clipIds.map((id) => p.clips[id]).find((c): c is VideoClip => c?.type === 'video')
  if (sel) return sel
  const t = st.playhead
  for (const track of p.tracks) {
    if (track.hidden || track.kind === 'audio') continue
    const c = Object.values(p.clips).find(
      (c): c is VideoClip => c.type === 'video' && c.trackId === track.id && c.enabled && c.start <= t && t < c.start + c.duration
    )
    if (c) return c
  }
  // Nothing under the playhead: the only video clip, if there is just one.
  const videos = Object.values(p.clips).filter((c: Clip): c is VideoClip => c.type === 'video')
  return videos.length === 1 ? videos[0] : null
}

/** Open the follow-cam picker for a clip (or the clip the follow-cam would act on). */
export function openFollowCam(clipId?: Id, fix = false): void {
  const id = clipId ?? followCamTarget()?.id
  if (!id) {
    toast('Add a video clip (or select one) to follow a player', 'info')
    return
  }
  useFollowDialog.setState({ clipId: id, fix })
}

interface Pick {
  x: number
  y: number
  w: number
  h: number
}

export function FollowCamDialog() {
  const { clipId, fix } = useFollowDialog()
  const clip = useEditor((s) => (clipId ? s.project.clips[clipId] : undefined)) as VideoClip | undefined
  const media = useEditor((s) => (clip ? s.project.media[clip.mediaId] : undefined))
  const canvas = useEditor((s) => s.project.settings)
  const [img, setImg] = useState<string | null>(null)
  const [pickSec, setPickSec] = useState(0)
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [box, setBox] = useState<Pick | null>(null)
  const [job, setJob] = useState<{ id: string; progress: number } | null>(null)
  const [path, setPath] = useState<TrackSample[]>([])
  const [prefs, setPrefs] = useState<FollowCam>(loadPrefs)
  const [format, setFormat] = useState<Format>('9:16')
  const stage = useRef<HTMLDivElement>(null)
  const live = useRef({ jobId: null as string | null, pickSec: 0, clipId: null as Id | null, fix: false, prefs, format })
  live.current = { ...live.current, pickSec, clipId, fix, prefs, format }

  const reset = () => {
    setImg(null)
    setBox(null)
    setDrag(null)
    setJob(null)
    setPath([])
  }
  const close = () => {
    if (live.current.jobId) void api.tracking.cancel(live.current.jobId)
    live.current.jobId = null
    useFollowDialog.setState({ clipId: null, fix: false })
    reset()
  }

  // Frame under the playhead (or the clip's first frame); default format.
  useEffect(() => {
    if (!clip || !media) return
    const st = editorStore.getState()
    const t = clamp(st.playhead, clip.start, clip.start + clip.duration - 1)
    const sec = sourceTimeAt(clip, t, media) / 1e6
    setPickSec(sec)
    const s = st.project.settings
    setFormat(clip.followCam || s.height >= s.width ? 'keep' : '9:16')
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
    return api.tracking.onEvent((e) => {
      const L = live.current
      if (!L.jobId || e.id !== L.jobId) return
      if (e.region) setBox(e.region)
      if (e.state === 'running') {
        setJob({ id: e.id, progress: e.progress })
        setPath((s) => [...s, ...e.samples])
        return
      }
      live.current.jobId = null
      setJob(null)
      if (e.state === 'done') finish(e.samples, e.region ?? null)
      else if (e.state === 'error') toast(e.error ?? 'Could not follow the player', 'error')
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  }, [clipId])

  const finish = (samples: TrackSample[], region: Pick | null) => {
    const L = live.current
    if (!L.clipId || !samples.length) return
    const pickUs = Math.round(L.pickSec * 1e6)
    const fmt = L.format
    const res = editorStore.getState().apply(L.fix ? 'Fix follow-cam' : 'Follow player', (p) => {
      const c = p.clips[L.clipId!]
      if (!c || c.type !== 'video') throw new Error('The clip was removed while the player was being tracked')
      if (fmt !== 'keep' && p.settings.aspectPreset !== fmt) {
        p.settings.aspectPreset = fmt
        p.settings.width = ASPECT_PRESETS[fmt].width
        p.settings.height = ASPECT_PRESETS[fmt].height
      }
      const merged = L.fix && c.tracking ? mergeTrackFrom(c.tracking.samples, samples, pickUs) : samples
      setClipTracking(p, c.id, { region: region ?? { x: 0.5, y: 0.5, w: 0.05, h: 0.1 }, startTime: pickUs, samples: merged })
      refreshFollowCam(p, c.id, L.fix ? {} : L.prefs)
    })
    if (!res.ok) {
      toast(res.error, 'error')
      return
    }
    const hidden = samples.filter((s) => s.confidence < 0.35).length
    toast(
      hidden > samples.length * 0.15
        ? 'Following the player. They were hidden or unclear for part of the clip; if the camera picks the wrong person, go to that moment and use “Fix from here”.'
        : 'Following the player. Fine-tune smoothness and zoom in the clip’s Follow-cam settings.',
      'success'
    )
    close()
  }

  if (!clipId || !clip || !media) return null
  const rot = media.rotation === 90 || media.rotation === 270
  const dispW = (rot ? media.height : media.width) ?? 1920
  const dispH = (rot ? media.width : media.height) ?? 1080

  const toFrac = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) }
  }
  const start = async (pick: Pick) => {
    const span = clip.duration * clip.speed
    const from = clip.sourceIn / 1e6
    const to = (clip.sourceIn + span) / 1e6
    const at = clamp(pickSec, from, to)
    const res = await api.tracking.start(exportSourcePath(media), {
      fromSec: from,
      toSec: to,
      pickSec: at,
      region: pick,
      width: dispW,
      height: dispH,
      fps: media.fps || editorStore.getState().project.settings.fps,
      mode: 'player',
      ...(fix && at > from + 0.05 ? { forwardOnly: true } : {})
    })
    if (!res.ok) {
      toast(res.error, 'error')
      return
    }
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
    setPath([])
    live.current.jobId = res.value.id
    setJob({ id: res.value.id, progress: 0 })
  }
  const nd = drag && { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) }
  const cur = canvas.width >= canvas.height ? 'landscape' : 'portrait'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal tracking-dialog followcam-dialog" role="dialog" aria-label="Follow a player" data-testid="followcam-dialog">
        <div className="modal__header">
          <h2>
            <Crosshair size={15} /> {fix ? 'Fix follow-cam from here' : 'Follow a player'}: {clip.name}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <X size={14} />
          </button>
        </div>
        {!fix && (
          <div className="followcam-dialog__options">
            <label>
              <span>Format</span>
              <select value={format} onChange={(e) => setFormat(e.target.value as Format)} disabled={!!job} data-testid="followcam-format">
                <option value="9:16">9:16 vertical (Reels, TikTok, Shorts)</option>
                <option value="4:5">4:5 (Instagram feed)</option>
                <option value="1:1">1:1 square</option>
                <option value="keep">
                  Keep current canvas ({canvas.width}×{canvas.height}, {cur})
                </option>
              </select>
            </label>
            <label>
              <span>Zoom {Math.round(prefs.zoom * 100)}%</span>
              <input
                type="range"
                min={FOLLOW_ZOOM_MIN}
                max={FOLLOW_ZOOM_MAX}
                step={0.05}
                value={prefs.zoom}
                disabled={!!job}
                aria-label="Follow-cam zoom"
                onChange={(e) => setPrefs((p) => ({ ...p, zoom: Number(e.target.value) }))}
              />
            </label>
            <label>
              <span>Camera: {prefs.smoothing < 0.35 ? 'quick' : prefs.smoothing > 0.75 ? 'calm' : 'balanced'}</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={prefs.smoothing}
                disabled={!!job}
                aria-label="Follow-cam smoothness"
                onChange={(e) => setPrefs((p) => ({ ...p, smoothing: Number(e.target.value) }))}
              />
            </label>
          </div>
        )}
        <p className="library-note tracking-dialog__hint">
          {job
            ? 'Following the player through the clip…'
            : fix
              ? 'Click the player you want at this moment. The camera is redone from here to the end of the clip.'
              : 'Click the player to follow (or drag a box around them). Works best on a fixed courtside camera.'}
        </p>
        <div
          className="tracking-dialog__stage"
          ref={stage}
          style={{ aspectRatio: `${dispW} / ${dispH}` }}
          data-testid="followcam-stage"
          onPointerDown={(e) => {
            if (job || !img) return
            ;(e.target as Element).setPointerCapture?.(e.pointerId)
            const p = toFrac(e)
            setBox(null)
            setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })
          }}
          onPointerMove={(e) => {
            if (!drag) return
            const p = toFrac(e)
            setDrag((d) => (d ? { ...d, x1: p.x, y1: p.y } : d))
          }}
          onPointerUp={() => {
            if (!drag) return
            const w = Math.abs(drag.x1 - drag.x0)
            const h = Math.abs(drag.y1 - drag.y0)
            setDrag(null)
            // A real drag = the user's own box; a click = find the player around it.
            const pick =
              w > 0.01 && h > 0.01
                ? { x: (drag.x0 + drag.x1) / 2, y: (drag.y0 + drag.y1) / 2, w, h }
                : { x: drag.x0, y: drag.y0, w: 0, h: 0 }
            if (pick.w) setBox(pick)
            void start(pick)
          }}
        >
          {img ? <img src={img} alt="" draggable={false} /> : <div className="tracking-dialog__loading">Loading frame…</div>}
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="tracking-dialog__overlay">
            {path.length > 1 && <polyline points={path.map((s) => `${s.x},${s.y}`).join(' ')} className="tracking-dialog__path" vectorEffect="non-scaling-stroke" />}
            {nd && <rect x={nd.x} y={nd.y} width={nd.w} height={nd.h} className="tracking-dialog__box" vectorEffect="non-scaling-stroke" />}
            {box && !nd && (
              <rect x={box.x - box.w / 2} y={box.y - box.h / 2} width={box.w} height={box.h} className="tracking-dialog__box" vectorEffect="non-scaling-stroke" data-testid="followcam-box" />
            )}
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
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
