/**
 * Record the screen (MI-023), the camera (MI-024) and sound straight into the
 * project, in any combination. Each input is previewed live, then recorded by
 * its own MediaRecorder (core/media/takePlacement.ts decides which files) and
 * streamed to main (main/media/capture.ts), which converts the takes in
 * <projects root>/Recordings. They land on the timeline where recording
 * started, in sync, as one undo step. While the screen records, the window can
 * hide itself (main/media/recordSession.ts).
 */
import { AppWindow, Circle, Mic, Monitor, Square, Video, Volume2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { placeTakes, planTakes, type TakeKind } from '@core/media/takePlacement'
import { formatTimecode } from '@core/model/time'
import type { MediaAsset } from '@core/model/types'
import type { CaptureSource } from '@shared/ipc'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { formatCombo } from '../../platform/shortcuts'
import { importPaths } from './importMedia'
import { setRecordChoices, useRecordState } from './recordState'
import { firstFrame, resendFrame, sourceTrack, steadyTrack } from './steadyTrack'

const VP8 = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
/** Encoded by the Mac's video hardware, so a Retina screen and the camera together stay smooth. */
const H264 = 'video/x-matroska;codecs=avc1,opus'
const AUDIO = ['audio/webm;codecs=opus', 'audio/webm']
const isMac = navigator.platform.startsWith('Mac')

type Phase = 'setup' | 'countdown' | 'recording' | 'saving'

interface Recorder {
  kind: TakeKind
  id: string
  rec: MediaRecorder
  stopped: Promise<void>
  chain: Promise<unknown>
  failed: string | null
}
interface Session {
  recorders: Recorder[]
  start: number
  t0: number
  timer: number
  cancelled: boolean
  ctx: AudioContext | null
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const stopStream = (s: MediaStream | null) => s?.getTracks().forEach((t) => {
    sourceTrack(t).stop()
    t.stop()
  })
const denied = (a: string) => a === 'denied' || a === 'restricted'

/** An input stream that is open while `key` is set, and reopened when it changes. */
function useLiveStream(key: string | null, open: () => Promise<MediaStream>): { stream: MediaStream | null; error: string | null } {
  const [state, setState] = useState<{ stream: MediaStream | null; error: string | null }>({ stream: null, error: null })
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    if (key === null) return
    let live = true
    let got: MediaStream | null = null
    openRef.current().then(
      (s) => {
        if (!live) return stopStream(s)
        got = s
        setState({ stream: s, error: null })
      },
      (e) => live && setState({ stream: null, error: errText(e) })
    )
    return () => {
      live = false
      stopStream(got)
      setState({ stream: null, error: null })
    }
  }, [key])
  return state
}

function LiveVideo({ stream, className, testId }: { stream: MediaStream; className: string; testId: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.srcObject = stream
    void v.play().catch(() => undefined)
    return () => void (v.srcObject = null)
  }, [stream])
  return <video ref={ref} className={className} muted playsInline data-testid={testId} />
}

function LevelMeter({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    let raf = 0
    const tick = () => {
      analyser.getFloatTimeDomainData(buf)
      let peak = 0
      for (const v of buf) peak = Math.max(peak, Math.abs(v))
      const db = 20 * Math.log10(Math.max(peak, 1e-6))
      ref.current?.style.setProperty('--level', String(Math.max(0, Math.min(1, (db + 60) / 60))))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      void ctx.close()
    }
  }, [stream])
  return <span className="recorder__meter" ref={ref} aria-label="Microphone level" />
}

function pickMime(kind: TakeKind, video: MediaStreamTrack | undefined, isWindow: boolean): string {
  if (kind === 'audio') return AUDIO.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
  const { width = 0, height = 0 } = (video && sourceTrack(video).getSettings()) ?? {}
  // A window can be resized mid-take, which only VP8/VP9 can follow; the hardware encoder tops out around 4K.
  if (isMac && !isWindow && width <= 4096 && height <= 2304 && MediaRecorder.isTypeSupported(H264)) return H264
  return VP8.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
}

export function RecordVideoDialog() {
  const open = useRecordState((s) => s.open)
  return open ? <Recorder /> : null
}

function Recorder() {
  const c = useRecordState((s) => s.choices)
  const [phase, setPhaseState] = useState<Phase>('setup')
  const [sources, setSources] = useState<CaptureSource[] | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [elapsed, setElapsed] = useState(0)
  const [count, setCount] = useState(0)
  const [progress, setProgress] = useState<number | null>(null)
  const fps = useEditor((s) => s.project.settings.fps)
  const session = useRef<Session | null>(null)
  const phaseRef = useRef<Phase>('setup')
  const phaseNow = (): Phase => phaseRef.current
  const mounted = useRef(true)
  const setPhase = (p: Phase) => {
    phaseRef.current = p
    if (mounted.current) setPhaseState(p)
  }

  const screen = useLiveStream(c.screen && sourceId ? `${sourceId}|${c.systemAudio}` : null, async () => {
    await api.record.selectSource(sourceId)
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: c.systemAudio })
    const video = s.getVideoTracks().map(steadyTrack)
    // Record is only offered once there is a picture; without one the file would start late.
    await Promise.all(video.map((t) => firstFrame(t)))
    return new MediaStream([...video, ...s.getAudioTracks()])
  })
  const camera = useLiveStream(c.camera ? `cam:${c.cameraId}` : null, async () => {
    if (denied(await api.record.access('camera'))) throw new Error('Allow CreatorLand in System Settings › Privacy & Security › Camera.')
    const want = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } }
    return withDevice(c.cameraId, (deviceId) => navigator.mediaDevices.getUserMedia({ video: { ...want, deviceId }, audio: false }))
  })
  const mic = useLiveStream(c.mic ? `mic:${c.micId}` : null, async () => {
    if (denied(await api.record.access('microphone'))) throw new Error('Allow CreatorLand in System Settings › Privacy & Security › Microphone.')
    return withDevice(c.micId, (deviceId) => navigator.mediaDevices.getUserMedia({ audio: { deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false }))
  })

  // Device names are only known once an input was opened, so list again then.
  useEffect(() => {
    let live = true
    const list = () => void navigator.mediaDevices.enumerateDevices().then((d) => live && setDevices(d), () => undefined)
    list()
    navigator.mediaDevices.addEventListener('devicechange', list)
    return () => {
      live = false
      navigator.mediaDevices.removeEventListener('devicechange', list)
    }
  }, [camera.stream, mic.stream])

  // Screens and windows; while there are none (permission just granted) look again every 1.5 s.
  const needSources = c.screen && !sources?.length
  useEffect(() => {
    if (!needSources) return
    let live = true
    let timer = 0
    const look = async () => {
      const r = await api.record.sources()
      if (!live) return
      setSources(r.ok ? r.value : [])
      if (r.ok && r.value.length) setSourceId((r.value.find((s) => s.kind === 'screen') ?? r.value[0]).id)
      else timer = window.setTimeout(look, 1500)
    }
    void look()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [needSources])

  useEffect(() => {
    mounted.current = true
    const offStop = api.record.onStopRequested(() => (phaseRef.current === 'countdown' ? abortCountdown() : stop()))
    const ratios = new Map<string, number>()
    const offProgress = api.record.onProgress((id, ratio) => {
      const all = session.current?.recorders ?? []
      ratios.set(id, ratio)
      if (all.length) setProgress(all.reduce((s, r) => s + (ratios.get(r.id) ?? 0), 0) / all.length)
    })
    return () => {
      mounted.current = false
      offStop()
      offProgress()
      // Leaving the editor mid-take keeps what was recorded.
      if (phaseRef.current === 'countdown') phaseRef.current = 'setup'
      stop()
      useRecordState.setState({ open: false })
    }
  }, [])

  const close = () => useRecordState.setState({ open: false })

  function abortCountdown() {
    if (phaseRef.current !== 'countdown') return
    setPhase('setup')
    void api.record.endSession()
  }

  async function start() {
    if (phaseRef.current !== 'setup') return
    setPhase('countdown')
    if (c.countdown) {
      for (let n = 3; n > 0; n--) {
        setCount(n)
        await new Promise((r) => setTimeout(r, 800))
        if (phaseNow() !== 'countdown') return
      }
    }
    setCount(0)
    const s: Session = { recorders: [], start: editorStore.getState().playhead, t0: 0, timer: 0, cancelled: false, ctx: null }
    try {
      const screenVideo = screen.stream?.getVideoTracks()[0]
      const cameraVideo = camera.stream?.getVideoTracks()[0]
      if ((c.screen && screenVideo?.readyState !== 'live') || (c.camera && cameraVideo?.readyState !== 'live')) throw new Error('The screen or camera went away. Pick it again.')
      let system: MediaStreamTrack | null = null
      if (c.screen && c.systemAudio) {
        const track = screen.stream?.getAudioTracks()[0]
        // macOS hands over an already ended track, without an error, when the permission is missing.
        if (track?.readyState !== 'live') throw new Error("Computer sound isn't available. Allow CreatorLand in System Settings › Privacy & Security › Screen & System Audio Recording, or turn Computer sound off.")
        // Through Web Audio the track also carries silence, so the file's sound never has holes.
        s.ctx = new AudioContext({ sampleRate: 48000 })
        const out = s.ctx.createMediaStreamDestination()
        s.ctx.createMediaStreamSource(new MediaStream([track])).connect(out)
        system = out.stream.getAudioTracks()[0]
      }
      const isWindow = sources?.find((x) => x.id === sourceId)?.kind === 'window'
      for (const plan of planTakes(c)) {
        const video = plan.kind === 'screen' ? screenVideo : plan.kind === 'camera' ? cameraVideo : undefined
        const audio = plan.audio === 'mic' ? mic.stream?.getAudioTracks()[0] : plan.audio === 'system' ? system : null
        const mimeType = pickMime(plan.kind, video, plan.kind === 'screen' && isWindow)
        const rec = new MediaRecorder(new MediaStream([video, audio].filter((t): t is MediaStreamTrack => !!t)), {
          ...(mimeType ? { mimeType } : {}),
          videoBitsPerSecond: plan.kind === 'screen' ? 16_000_000 : 12_000_000,
          audioBitsPerSecond: 192_000
        })
        const begun = await api.record.begin(plan.kind)
        if (!begun.ok) throw new Error(begun.error)
        const r: Recorder = { kind: plan.kind, id: begun.value, rec, failed: null, chain: Promise.resolve(), stopped: Promise.resolve() }
        r.stopped = new Promise((res) => rec.addEventListener('stop', () => res()))
        rec.ondataavailable = (e) => {
          if (!e.data.size) return
          r.chain = r.chain.then(async () => {
            if (r.failed || s.cancelled) return
            const w = await api.record.chunk(r.id, new Uint8Array(await e.data.arrayBuffer()))
            if (!w.ok) {
              r.failed = w.error
              stop()
            }
          })
        }
        rec.onerror = () => stop()
        // The source ending (window closed, camera unplugged) stops the whole recording.
        video?.addEventListener('ended', () => session.current === s && stop())
        s.recorders.push(r)
      }
      await api.record.startSession(c.screen && c.hide)
      if (phaseNow() !== 'countdown') throw null
      session.current = s
      for (const r of s.recorders) r.rec.start(1000)
      if (c.screen && screenVideo) resendFrame(screenVideo)
      s.t0 = performance.now()
      s.timer = window.setInterval(() => setElapsed(performance.now() - s.t0), 200)
      setPhase('recording')
    } catch (e) {
      session.current = null
      for (const r of s.recorders) {
        if (r.rec.state !== 'inactive') r.rec.stop()
        void api.record.cancel(r.id)
      }
      void s.ctx?.close()
      await api.record.endSession()
      if (e) toast(`Could not start recording: ${errText(e)}`, 'error')
      setPhase('setup')
    }
  }

  function stop(discard = false) {
    const s = session.current
    if (!s || phaseRef.current !== 'recording') return
    s.cancelled = discard
    const duration = performance.now() - s.t0
    window.clearInterval(s.timer)
    // All in one go, so every file ends at the same moment.
    for (const r of s.recorders) if (r.rec.state !== 'inactive') r.rec.stop()
    setPhase('saving')
    void finish(s, duration)
  }

  async function finish(s: Session, duration: number) {
    void api.record.endSession()
    const saved: { kind: TakeKind; path: string }[] = []
    await Promise.all(
      s.recorders.map(async (r) => {
        await r.stopped
        await r.chain
        if (s.cancelled) return api.record.cancel(r.id)
        const f = await api.record.finish(r.id, duration)
        if (r.failed) toast(`Recording stopped early: ${r.failed}`, 'error')
        if (f.ok) saved.push({ kind: r.kind, path: f.value })
        else toast(f.error, 'error')
      })
    )
    void s.ctx?.close()
    try {
      if (saved.length) {
        const mergeKey = `record-${Date.now()}`
        const assets: { media: MediaAsset; kind: TakeKind }[] = []
        for (const t of saved) {
          const [media] = await importPaths([t.path], { quiet: true, includeExisting: true, mergeKey })
          if (!media) throw new Error(`The recording could not be imported. It is saved at ${t.path}`)
          assets.push({ media, kind: t.kind })
        }
        const placed = editorStore.getState().apply('Add recording', (p) => placeTakes(p, assets, s.start), { mergeKey })
        if (!placed.ok) throw new Error(placed.error)
        editorStore.getState().select(placed.value)
        toast('Recording added to the timeline', 'success')
      }
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      session.current = null
      close()
    }
  }

  const cameras = devices.filter((d) => d.kind === 'videoinput')
  const mics = devices.filter((d) => d.kind === 'audioinput')
  const setup = phase === 'setup'
  const ready = (c.screen || c.camera || c.mic) && (!c.screen || !!screen.stream) && (!c.camera || !!camera.stream) && (!c.mic || !!mic.stream)
  const toggles = [
    { key: 'screen', label: 'Screen', icon: <Monitor size={15} />, error: screen.error },
    { key: 'camera', label: 'Camera', icon: <Video size={15} />, error: camera.error },
    { key: 'mic', label: 'Microphone', icon: <Mic size={15} />, error: mic.error },
    { key: 'systemAudio', label: 'Computer sound', icon: <Volume2 size={15} />, error: null }
  ] as const

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setup && close()}>
      <div className="modal record-dialog" role="dialog" aria-label="Record" data-testid="record-video-dialog" onKeyDown={(e) => e.key === 'Escape' && (setup ? close() : abortCountdown())}>
        <header className="modal__header">
          <h2>Record</h2>
          <button type="button" className="icon-btn" aria-label="Close" disabled={!setup} onClick={close}>
            <X size={15} />
          </button>
        </header>
        <div className="modal__body record-dialog__body">
          <div className="record-dialog__stage">
            {screen.stream && <LiveVideo stream={screen.stream} className="record-dialog__preview" testId="record-screen-preview" />}
            {camera.stream && <LiveVideo stream={camera.stream} className={screen.stream ? 'record-dialog__pip' : 'record-dialog__preview'} testId="record-camera-preview" />}
            {!c.screen && !c.camera && (
              <span className="record-dialog__empty">
                <Mic size={28} /> {c.mic ? 'Voice only' : 'Turn on something to record'}
              </span>
            )}
            {phase === 'countdown' && count > 0 && <div className="record-dialog__count">{count}</div>}
          </div>
          {setup && (
            <div className="record-dialog__controls">
              <div className="record-dialog__toggles" role="group" aria-label="What to record">
                {toggles.map((t) => {
                  const off = t.key === 'systemAudio' && !c.screen
                  const on = c[t.key] && !off
                  return (
                    <button
                      key={t.key}
                      type="button"
                      className={`record-dialog__toggle${on ? ' is-on' : ''}`}
                      aria-pressed={on}
                      disabled={off}
                      data-testid={`record-toggle-${t.key}`}
                      data-tooltip={t.key === 'systemAudio' ? 'What plays on your computer, recorded with the screen' : undefined}
                      onClick={() => setRecordChoices({ [t.key]: !c[t.key] })}
                    >
                      {t.icon} {t.label}
                    </button>
                  )
                })}
              </div>
              {toggles.map((t) => c[t.key] && t.error && (
                <p key={t.key} className="record-dialog__error" role="alert">
                  {t.label} could not be opened. {t.error}
                </p>
              ))}
              {c.screen && (
                <div className="record-dialog__sources" role="listbox" aria-label="Screen or window">
                  {sources === null && <p className="library-note">Looking for screens…</p>}
                  {sources?.length === 0 && <p className="library-note">No screen can be recorded. On a Mac, allow CreatorLand in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen CreatorLand.</p>}
                  {sources?.map((s) => (
                    <button key={s.id} type="button" role="option" aria-selected={s.id === sourceId} className={`record-dialog__source${s.id === sourceId ? ' is-on' : ''}`} onClick={() => setSourceId(s.id)} title={s.name}>
                      {s.thumbnail ? <img src={s.thumbnail} alt="" /> : s.kind === 'screen' ? <Monitor size={20} /> : <AppWindow size={20} />}
                      <span>{s.name}</span>
                    </button>
                  ))}
                </div>
              )}
              {c.camera && (
                <label className="audio-props__row">
                  <span>Camera</span>
                  <DeviceSelect label="Camera" list={cameras} value={c.cameraId} onChange={(cameraId) => setRecordChoices({ cameraId })} />
                </label>
              )}
              {c.mic && (
                <label className="audio-props__row">
                  <span>Microphone</span>
                  <DeviceSelect label="Microphone" list={mics} value={c.micId} onChange={(micId) => setRecordChoices({ micId })} />
                  {mic.stream && <LevelMeter stream={mic.stream} />}
                </label>
              )}
              <label className="prop-check">
                <input type="checkbox" checked={c.countdown} data-testid="record-countdown" onChange={(e) => setRecordChoices({ countdown: e.target.checked })} />
                Count down from 3
              </label>
              {c.screen && (
                <label className="prop-check">
                  <input type="checkbox" checked={c.hide} data-testid="record-hide" onChange={(e) => setRecordChoices({ hide: e.target.checked })} />
                  Hide CreatorLand while recording
                </label>
              )}
              <p className="library-note">
                {c.screen && c.hide ? `To stop, press ${formatCombo('Mod+Alt+R')} or click the red dot in the menu bar. ` : ''}
                The recording lands at the playhead{c.screen && c.camera ? ', with the camera and the screen on separate tracks' : ''}.
              </p>
            </div>
          )}
          {phase === 'recording' && (
            <div className="recorder__time mono" data-testid="record-video-time">
              <span className="recorder__dot" /> {formatTimecode(Math.round(elapsed * 1000), fps)}
            </div>
          )}
          {phase === 'saving' && (
            <p className="library-note" role="status">
              Saving the recording…{progress !== null ? ` ${Math.round(progress * 100)}%` : ''}
            </p>
          )}
        </div>
        <footer className="modal__footer">
          {setup && (
            <>
              <button type="button" className="btn" onClick={close}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary" data-testid="record-video-start" disabled={!ready} onClick={() => void start()}>
                <Circle size={12} fill="currentColor" /> Record
              </button>
            </>
          )}
          {phase === 'countdown' && (
            <button type="button" className="btn" onClick={abortCountdown}>
              Cancel
            </button>
          )}
          {phase === 'recording' && (
            <>
              <button type="button" className="btn" data-testid="record-video-discard" onClick={() => stop(true)}>
                Discard
              </button>
              <button type="button" className="btn btn--primary" data-testid="record-video-stop" onClick={() => stop()}>
                <Square size={11} fill="currentColor" /> Stop
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  )
}

/** Open the remembered device, or the default one when it is no longer connected. */
async function withDevice(id: string, open: (deviceId: ConstrainDOMString | undefined) => Promise<MediaStream>): Promise<MediaStream> {
  if (!id) return open(undefined)
  try {
    return await open({ exact: id })
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return open(undefined)
    throw e
  }
}

function DeviceSelect({ label, list, value, onChange }: { label: string; list: MediaDeviceInfo[]; value: string; onChange(id: string): void }) {
  return (
    <select value={list.some((d) => d.deviceId === value) ? value : ''} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      <option value="">Default {label.toLowerCase()}</option>
      {list
        .filter((d) => d.deviceId && d.deviceId !== 'default')
        .map((d, i) => (
          <option key={d.deviceId} value={d.deviceId}>
            {d.label || `${label} ${i + 1}`}
          </option>
        ))}
    </select>
  )
}
