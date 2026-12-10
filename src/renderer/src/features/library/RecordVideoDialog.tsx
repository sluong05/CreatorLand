/**
 * Record the screen (MI-023) or the camera (MI-024) straight into the
 * project. Picks a screen/window (desktopCapturer thumbnails) or a camera,
 * optionally a microphone, shows a live preview, records with MediaRecorder
 * and streams the chunks to main (main/media/capture.ts), which converts the
 * take to an MP4 in <projects root>/Recordings. The file is imported and
 * placed at the playhead (where recording started) on a new top video track
 * (core/media/takePlacement.ts), as one undo step.
 */
import { Circle, Monitor, Square, Video, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { placeTake } from '@core/media/takePlacement'
import { formatTimecode } from '@core/model/time'
import type { CaptureKind, CaptureSource } from '@shared/ipc'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { importPaths } from './importMedia'

/** Window event that opens the recorder: `detail` = 'screen' | 'camera'. */
export const RECORD_VIDEO_EVENT = 'creatorland:record-video'
export function openVideoRecorder(kind: CaptureKind): void {
  window.dispatchEvent(new CustomEvent(RECORD_VIDEO_EVENT, { detail: kind }))
}

const MIME_CANDIDATES = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']

type Phase = 'setup' | 'recording' | 'saving'

function stopStream(s: MediaStream | null) {
  s?.getTracks().forEach((t) => t.stop())
}

export function RecordVideoDialog() {
  const [kind, setKind] = useState<CaptureKind | null>(null)
  const [phase, setPhase] = useState<Phase>('setup')
  const [sources, setSources] = useState<CaptureSource[] | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [cameraId, setCameraId] = useState('')
  const [micId, setMicId] = useState('') // '' = default, 'none' = no sound
  const [preview, setPreview] = useState<MediaStream | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const fps = useEditor((s) => s.project.settings.fps)
  const videoRef = useRef<HTMLVideoElement>(null)
  const previewRef = useRef<MediaStream | null>(null)
  previewRef.current = preview
  const take = useRef<{ rec: MediaRecorder; mic: MediaStream | null; id: string; chain: Promise<unknown>; failed: string | null; start: number; t0: number; timer: number; cancelled: boolean } | null>(null)

  useEffect(() => {
    const open = (e: Event) => {
      const k = (e as CustomEvent).detail
      if (k !== 'screen' && k !== 'camera') return
      if (take.current) return
      setKind(k)
      setPhase('setup')
      setSources(null)
      setSourceId('')
      setElapsed(0)
    }
    window.addEventListener(RECORD_VIDEO_EVENT, open)
    return () => window.removeEventListener(RECORD_VIDEO_EVENT, open)
  }, [])

  // Devices and (screen) sources when the dialog opens.
  useEffect(() => {
    if (!kind) return
    let live = true
    void (async () => {
      if (kind === 'camera') {
        const access = await api.record.access('camera')
        if (access === 'denied' || access === 'restricted') toast('Camera access is off. Allow CreatorLand in System Settings › Privacy & Security › Camera.', 'error')
      } else {
        const r = await api.record.sources()
        if (!live) return
        if (!r.ok) toast(r.error, 'error')
        else {
          setSources(r.value)
          if (r.value[0]) setSourceId(r.value.find((s) => s.kind === 'screen')?.id ?? r.value[0].id)
        }
      }
      try {
        const list = await navigator.mediaDevices.enumerateDevices()
        if (!live) return
        setCameras(list.filter((d) => d.kind === 'videoinput'))
        setMics(list.filter((d) => d.kind === 'audioinput'))
      } catch {
        /* no device list */
      }
    })()
    return () => {
      live = false
    }
  }, [kind])

  // No screen yet (permission just granted, or the capturer came up empty): look again every 1.5 s.
  useEffect(() => {
    if (kind !== 'screen' || !sources || sources.length) return
    let live = true
    const timer = setInterval(async () => {
      const r = await api.record.sources()
      if (!live || !r.ok || !r.value.length) return
      setSources(r.value)
      setSourceId(r.value.find((s) => s.kind === 'screen')?.id ?? r.value[0].id)
    }, 1500)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [kind, sources])

  // Live preview of the chosen screen / camera.
  useEffect(() => {
    if (!kind || take.current) return
    if (kind === 'screen' && !sourceId) return
    let live = true
    let got: MediaStream | null = null
    void (async () => {
      try {
        if (kind === 'screen') {
          await api.record.selectSource(sourceId)
          got = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false })
        } else {
          got = await navigator.mediaDevices.getUserMedia({ video: { deviceId: cameraId ? { exact: cameraId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }, audio: false })
        }
        if (!live) return stopStream(got)
        setPreview(got)
      } catch (e) {
        if (live) toast(`Could not open the ${kind === 'screen' ? 'screen' : 'camera'}: ${e instanceof Error ? e.message : e}`, 'error')
      }
    })()
    return () => {
      live = false
      // Source changed or dialog closed (never while a take records from it).
      if (got && !take.current) {
        stopStream(got)
        setPreview((cur) => (cur === got ? null : cur))
      }
    }
  }, [kind, sourceId, cameraId])

  useEffect(() => {
    const v = videoRef.current
    if (v && v.srcObject !== preview) {
      v.srcObject = preview
      if (preview) void v.play().catch(() => undefined)
    }
  }, [preview])

  function close() {
    if (take.current) return cancel()
    stopStream(previewRef.current)
    setPreview(null)
    setKind(null)
  }

  async function start() {
    const video = previewRef.current
    if (!kind || !video || take.current) return
    let mic: MediaStream | null = null
    if (micId !== 'none') {
      const access = await api.record.access('microphone')
      if (access === 'denied' || access === 'restricted') toast('Microphone access is off; recording without sound.', 'error')
      else {
        try {
          mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: micId ? { exact: micId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false })
        } catch (e) {
          toast(`Could not open the microphone (${e instanceof Error ? e.message : e}); recording without sound.`, 'error')
        }
      }
    }
    const begun = await api.record.begin(kind)
    if (!begun.ok) {
      stopStream(mic)
      return toast(begun.error, 'error')
    }
    const stream = new MediaStream([...video.getVideoTracks(), ...(mic?.getAudioTracks() ?? [])])
    const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
    const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 12_000_000, audioBitsPerSecond: 192_000 })
    const t = { rec, mic, id: begun.value, chain: Promise.resolve() as Promise<unknown>, failed: null as string | null, start: editorStore.getState().playhead, t0: 0, timer: 0, cancelled: false }
    take.current = t
    rec.ondataavailable = (e) => {
      if (!e.data.size) return
      t.chain = t.chain.then(async () => {
        if (t.failed || t.cancelled) return
        const r = await api.record.chunk(t.id, new Uint8Array(await e.data.arrayBuffer()))
        if (!r.ok) t.failed = r.error
      })
    }
    rec.onstart = () => {
      t.t0 = performance.now()
      t.timer = window.setInterval(() => setElapsed(performance.now() - t.t0), 200)
    }
    rec.onstop = () => void finish(t)
    // The source ending (window closed, "Stop sharing") stops the take.
    video.getVideoTracks()[0]?.addEventListener('ended', () => rec.state !== 'inactive' && rec.stop())
    setPhase('recording')
    rec.start(1000)
  }

  function stop() {
    const t = take.current
    if (t && t.rec.state !== 'inactive') {
      setPhase('saving')
      t.rec.stop()
    }
  }

  function cancel() {
    const t = take.current
    if (!t) return
    t.cancelled = true
    if (t.rec.state !== 'inactive') t.rec.stop()
    else void finish(t)
  }

  async function finish(t: NonNullable<typeof take.current>) {
    window.clearInterval(t.timer)
    stopStream(t.mic)
    await t.chain
    const k = kind
    try {
      if (t.cancelled) {
        await api.record.cancel(t.id)
        return
      }
      if (t.failed) {
        await api.record.cancel(t.id)
        throw new Error(t.failed)
      }
      const r = await api.record.finish(t.id)
      if (!r.ok) throw new Error(r.error)
      const [asset] = await importPaths([r.value])
      const media = asset ?? Object.values(editorStore.getState().project.media).find((m) => m.path === r.value)
      if (!media) throw new Error('The recording could not be imported')
      const placed = editorStore.getState().apply(k === 'screen' ? 'Record screen' : 'Record camera', (p) => placeTake(p, media, t.start, k ?? 'camera'))
      if (!placed.ok) throw new Error(placed.error)
      editorStore.getState().select([placed.value])
      toast(k === 'screen' ? 'Screen recording added to the timeline' : 'Camera recording added to the timeline', 'success')
    } catch (e) {
      toast(`Recording failed: ${e instanceof Error ? e.message : e}`, 'error')
    } finally {
      take.current = null
      stopStream(previewRef.current)
      setPreview(null)
      setPhase('setup')
      setKind(null)
    }
  }

  if (!kind) return null
  const title = kind === 'screen' ? 'Record screen' : 'Record camera'
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && phase === 'setup' && close()}>
      <div className="modal record-dialog" role="dialog" aria-label={title} data-testid="record-video-dialog" onKeyDown={(e) => e.key === 'Escape' && phase === 'setup' && close()}>
        <header className="modal__header">
          <h2>
            {kind === 'screen' ? <Monitor size={15} /> : <Video size={15} />} {title}
          </h2>
          <button type="button" className="icon-btn" aria-label="Close" disabled={phase === 'saving'} onClick={close}>
            <X size={15} />
          </button>
        </header>
        <div className="modal__body record-dialog__body">
          <video ref={videoRef} className="record-dialog__preview" muted playsInline data-testid="record-video-preview" />
          {phase === 'setup' && (
            <div className="record-dialog__controls">
              {kind === 'screen' && (
                <div className="record-dialog__sources" role="listbox" aria-label="Screen or window">
                  {sources === null && <p className="library-note">Looking for screens…</p>}
                  {sources?.length === 0 && <p className="library-note">No screen can be recorded. On a Mac, allow CreatorLand in System Settings › Privacy & Security › Screen Recording.</p>}
                  {sources?.map((s) => (
                    <button key={s.id} type="button" role="option" aria-selected={s.id === sourceId} className={`record-dialog__source${s.id === sourceId ? ' is-on' : ''}`} onClick={() => setSourceId(s.id)} title={s.name}>
                      {s.thumbnail ? <img src={s.thumbnail} alt="" /> : <Monitor size={20} />}
                      <span>{s.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {kind === 'camera' && (
                <label className="audio-props__row">
                  <span>Camera</span>
                  <select value={cameraId} aria-label="Camera" onChange={(e) => setCameraId(e.target.value)}>
                    <option value="">Default camera</option>
                    {cameras.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="audio-props__row">
                <span>Sound</span>
                <select value={micId} aria-label="Microphone" data-testid="record-video-mic" onChange={(e) => setMicId(e.target.value)}>
                  <option value="">Default microphone</option>
                  {mics.map((d, i) => (
                    <option key={d.deviceId || i} value={d.deviceId}>
                      {d.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
                  <option value="none">No sound</option>
                </select>
              </label>
              <p className="library-note">The take is placed at the playhead on a new track. Recordings are saved in CreatorLand/Recordings.</p>
            </div>
          )}
          {phase === 'recording' && (
            <div className="recorder__time mono" data-testid="record-video-time">
              <span className="recorder__dot" /> {formatTimecode(Math.round(elapsed * 1000), fps)}
            </div>
          )}
          {phase === 'saving' && <p className="library-note">Saving the recording…</p>}
        </div>
        <footer className="modal__footer">
          {phase === 'setup' && (
            <>
              <button type="button" className="btn" onClick={close}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary" data-testid="record-video-start" disabled={!preview} onClick={() => void start()}>
                <Circle size={12} fill="currentColor" /> Record
              </button>
            </>
          )}
          {phase === 'recording' && (
            <>
              <button type="button" className="btn" onClick={cancel}>
                Discard
              </button>
              <button type="button" className="btn btn--primary" data-testid="record-video-stop" onClick={stop}>
                <Square size={11} fill="currentColor" /> Stop
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
