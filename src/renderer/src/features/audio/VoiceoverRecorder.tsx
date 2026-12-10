/**
 * Voice-over recording with the computer's microphone. Records with
 * MediaRecorder (optionally while the project plays, so you can talk over
 * the picture), then main converts it to a WAV in <projects>/Recordings,
 * it's imported like any media file and placed on a voice-over track at the
 * time the recording started. Voice-over tracks drive auto-ducking.
 */
import '../../styles/audio.css'
import { Circle, Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { findOrCreateVoiceoverTrack } from '@core/audio/operations'
import { createAudioClip } from '@core/model/factories'
import { recordPlan, takePlacement, PUNCH_PREROLL, type RecordStopMode } from '@core/audio/recording'
import { projectDuration } from '@core/model/queries'
import { timelineRange } from '@core/timeline/range'
import { addClip } from '@core/timeline/operations'
import { formatTimecode } from '@core/model/time'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { api } from '../../platform/api'
import { importPaths } from '../library/importMedia'
import { MAX_RECORD_OFFSET_MS, useAudioPrefs } from './audioPrefs'
import { onRecorderToggle, setRecorderPhase } from './recorderBus'

/**
 * Measured input delay (µs) of the microphone path: the track's reported
 * latency when the browser has it, else the capture context's base latency.
 */
export function inputLatencyUs(stream: MediaStream, ctx: BaseAudioContext): number {
  const track = stream.getAudioTracks()[0]
  const reported = (track?.getSettings() as MediaTrackSettings & { latency?: number })?.latency
  const s = typeof reported === 'number' && Number.isFinite(reported) && reported > 0 ? reported : (ctx as AudioContext).baseLatency || 0
  return Math.round(Math.min(0.5, s) * 1e6)
}

type Phase = 'idle' | 'countdown' | 'recording' | 'saving'

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']

/** Place an imported recording on a voice-over track at `start`, compensating `latencyUs`. Returns the new clip id. */
export function placeRecording(mediaId: string, start: number, latencyUs = 0, keep: { in: number; out: number } | null = null): string | null {
  const st = editorStore.getState()
  const media = st.project.media[mediaId]
  if (!media) return null
  const r = st.apply('Record voice-over', (p) => {
    const at = takePlacement(start, latencyUs, media.duration, keep)
    if (!at) throw new Error('Nothing was recorded inside the In–Out range')
    const base = createAudioClip(media, { trackId: '', start: at.start })
    const probe = { ...base, sourceIn: at.sourceIn, duration: at.duration }
    const track = findOrCreateVoiceoverTrack(p, probe.start, probe.duration)
    return addClip(p, { ...probe, trackId: track.id, name: media.name.replace(/\.wav$/i, '') }).id
  })
  if (!r.ok) {
    toast(r.error, 'error')
    return null
  }
  st.select([r.value])
  return r.value
}

export function VoiceoverRecorder() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [count, setCount] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [playAlong, setPlayAlong] = useState(true)
  const [countIn, setCountIn] = useState(true)
  // AU-034: stop by hand, at the project end, or punch in over In–Out with pre-roll.
  const [stopMode, setStopMode] = useState<RecordStopMode>('manual')
  const hasRange = useEditor((s) => !!timelineRange(s.project))
  const fps = useEditor((s) => s.project.settings.fps)
  const meterRef = useRef<HTMLSpanElement>(null)
  const session = useRef<{ stream: MediaStream; rec: MediaRecorder; ctx: AudioContext; chunks: Blob[]; start: number; t0: number; raf: number; cancelled: boolean; latencyUs: number; stopAt: number | null; keep: { in: number; out: number } | null } | null>(null)
  const offsetMs = useAudioPrefs((s) => s.recordOffsetMs)
  const setPrefs = useAudioPrefs((s) => s.set)
  // Toolbar mic button / R: start when idle, stop when recording (AU-033).
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  const toggleRef = useRef<() => void>(() => undefined)
  toggleRef.current = () => {
    if (phaseRef.current === 'idle') void start()
    else if (phaseRef.current === 'recording' || phaseRef.current === 'countdown') stop(phaseRef.current === 'countdown')
  }
  useEffect(() => onRecorderToggle(() => toggleRef.current()), [])
  useEffect(() => setRecorderPhase(phase), [phase])
  useEffect(() => () => setRecorderPhase('idle'), [])

  const refreshDevices = async () => {
    try {
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
      setDevices(list)
    } catch {
      /* ignore */
    }
  }
  useEffect(() => {
    void refreshDevices()
    return () => teardown()
  }, [])

  function teardown() {
    const s = session.current
    if (!s) return
    cancelAnimationFrame(s.raf)
    s.stream.getTracks().forEach((t) => t.stop())
    void s.ctx.close()
    session.current = null
  }

  async function start() {
    if (phase !== 'idle') return
    const access = await api.audio.micAccess()
    if (access === 'denied' || access === 'restricted') {
      toast('Microphone access is off. Allow CreatorLand in System Settings › Privacy & Security › Microphone.', 'error')
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
        video: false
      })
    } catch (e) {
      toast(`Could not open the microphone: ${e instanceof Error ? e.message : e}`, 'error')
      return
    }
    void refreshDevices()
    const mimeType = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
    const rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 256_000 } : undefined)
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    const st0 = editorStore.getState()
    const plan = recordPlan(stopMode, st0.playhead, projectDuration(st0.project), timelineRange(st0.project))
    if (plan.playFrom !== st0.playhead) st0.setPlayhead(plan.playFrom)
    const s = { stream, rec, ctx, chunks: [] as Blob[], start: 0, t0: 0, raf: 0, cancelled: false, latencyUs: 0, stopAt: plan.stopAt, keep: plan.keep }
    session.current = s
    const meter = () => {
      analyser.getFloatTimeDomainData(buf)
      let peak = 0
      for (const v of buf) peak = Math.max(peak, Math.abs(v))
      const db = 20 * Math.log10(Math.max(peak, 1e-6))
      meterRef.current?.style.setProperty('--level', String(Math.max(0, Math.min(1, (db + 60) / 60))))
      if (s.t0) setElapsed(performance.now() - s.t0)
      // Auto-stop once the playhead reaches the stop point (or playback ended there).
      if (s.t0 && s.stopAt !== null && session.current === s && s.rec.state === 'recording') {
        const ed = editorStore.getState()
        if (ed.playhead >= s.stopAt || (!ed.playing && performance.now() - s.t0 > 300)) {
          stop()
          return
        }
      }
      s.raf = requestAnimationFrame(meter)
    }
    s.raf = requestAnimationFrame(meter)
    rec.ondataavailable = (e) => e.data.size && s.chunks.push(e.data)
    rec.onstart = () => {
      const st = editorStore.getState()
      s.start = st.playhead
      s.t0 = performance.now()
      s.latencyUs = inputLatencyUs(stream, ctx) + useAudioPrefs.getState().recordOffsetMs * 1000
      if ((playAlong || s.stopAt !== null) && !st.playing) st.setPlaying(true)
    }
    rec.onstop = () => void finish(s, rec.mimeType || mimeType)

    if (countIn) {
      setPhase('countdown')
      for (let n = 3; n > 0; n--) {
        if (session.current !== s) return
        setCount(n)
        await new Promise((r) => setTimeout(r, 700))
      }
      if (session.current !== s) return
    }
    setPhase('recording')
    rec.start(500)
  }

  function stop(cancel = false) {
    const s = session.current
    if (!s) return
    s.cancelled = cancel
    const st = editorStore.getState()
    if (st.playing) st.setPlaying(false)
    if (s.rec.state !== 'inactive') {
      setPhase('saving')
      s.rec.stop()
    } else {
      teardown()
      setPhase('idle')
    }
  }

  async function finish(s: NonNullable<typeof session.current>, mime: string) {
    const start = s.start
    const latencyUs = s.latencyUs
    const keep = s.keep
    teardown()
    if (s.cancelled) {
      setPhase('idle')
      return
    }
    try {
      const blob = new Blob(s.chunks, { type: mime })
      const r = await api.audio.saveRecording(new Uint8Array(await blob.arrayBuffer()), mime)
      if (!r.ok) throw new Error(r.error)
      const [asset] = await importPaths([r.value])
      const media = asset ?? Object.values(editorStore.getState().project.media).find((m) => m.path === r.value)
      if (!media) throw new Error('The recording could not be imported')
      if (placeRecording(media.id, start, latencyUs, keep)) toast('Voice-over added to the timeline', 'success')
    } catch (e) {
      toast(`Recording failed: ${e instanceof Error ? e.message : e}`, 'error')
    } finally {
      setPhase('idle')
      setElapsed(0)
    }
  }

  const busy = phase !== 'idle'
  return (
    <div className="recorder" data-testid="voiceover-recorder">
      <div className="recorder__head">
        <Mic size={15} />
        <span>Voice-over</span>
        <span className="recorder__meter" ref={meterRef} aria-hidden />
      </div>
      {phase === 'idle' && (
        <>
          {devices.length > 1 && (
            <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} aria-label="Microphone">
              <option value="">Default microphone</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Microphone'}
                </option>
              ))}
            </select>
          )}
          <label className="prop-check">
            <input type="checkbox" checked={playAlong} onChange={(e) => setPlayAlong(e.target.checked)} />
            Play the project while recording
          </label>
          <label className="prop-check">
            <input type="checkbox" checked={countIn} onChange={(e) => setCountIn(e.target.checked)} />
            3-second count-in
          </label>
          <label className="audio-props__row">
            <span>Stop</span>
            <select value={stopMode === 'range' && !hasRange ? 'manual' : stopMode} aria-label="When recording stops" data-testid="record-stop-mode" onChange={(e) => setStopMode(e.target.value as RecordStopMode)}>
              <option value="manual">When I press Stop</option>
              <option value="projectEnd">At the end of the project</option>
              <option value="range" disabled={!hasRange}>
                Punch in over In–Out ({PUNCH_PREROLL / 1e6} s pre-roll)
              </option>
            </select>
          </label>
          <label className="audio-props__row recorder__latency" data-tooltip="Recordings are moved earlier by the measured microphone delay plus this. Raise it if voice-overs land late, lower it if they land early.">
            <span>Sync</span>
            <input
              type="number"
              min={-MAX_RECORD_OFFSET_MS}
              max={MAX_RECORD_OFFSET_MS}
              step={5}
              value={offsetMs}
              aria-label="Recording latency compensation (ms)"
              data-testid="record-offset"
              onChange={(e) => setPrefs({ recordOffsetMs: Number(e.target.value) || 0 })}
            />
            <span className="mono">ms</span>
          </label>
          <button type="button" className="btn btn--primary recorder__btn" data-testid="record-start" onClick={() => void start()}>
            <Circle size={12} fill="currentColor" /> Record at playhead
          </button>
          <p className="library-note">Use headphones so the project's sound isn't recorded. Recordings are saved in CreatorLand/Recordings.</p>
        </>
      )}
      {phase === 'countdown' && <div className="recorder__count">{count}</div>}
      {phase === 'recording' && (
        <>
          <div className="recorder__time mono">
            <span className="recorder__dot" /> {formatTimecode(Math.round(elapsed * 1000), fps)}
          </div>
          <div className="prop-row">
            <button type="button" className="btn btn--primary" data-testid="record-stop" onClick={() => stop()}>
              <Square size={11} fill="currentColor" /> Stop
            </button>
            <button type="button" className="btn" onClick={() => stop(true)}>
              Discard
            </button>
          </div>
        </>
      )}
      {phase === 'saving' && <p className="library-note">Saving recording…</p>}
      {busy && phase === 'countdown' && (
        <button type="button" className="btn" onClick={() => stop(true)}>
          Cancel
        </button>
      )}
    </div>
  )
}
