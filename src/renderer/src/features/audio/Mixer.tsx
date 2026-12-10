/**
 * Mixer popover (transport bar): master volume with a stereo meter, and per
 * track volume, mute, solo, voice-over flag and level meter. Track/master
 * faders move bus gains live without rescheduling playback (see mixGraph.ts).
 */
import '../../styles/audio.css'
import { Mic, SlidersVertical, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_DUCKING, dbToGain, gainToDb } from '@core/audio/ducking'
import { updateTrack } from '@core/timeline/operations'
import type { Project, Track } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'
import { playback } from '../preview/playback'

const MIN_DB = -60
const MAX_DB = 12

const toDb = (g: number) => (g <= dbToGain(MIN_DB) ? MIN_DB : Math.round(gainToDb(g) * 10) / 10)
const fromDb = (db: number) => (db <= MIN_DB ? 0 : dbToGain(db))
const fmtDb = (db: number) => (db <= MIN_DB ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`)

function meterFrac(lin: number): number {
  const db = 20 * Math.log10(Math.max(lin, 1e-6))
  return Math.max(0, Math.min(1, (db + 60) / 60))
}

let gesture = 0

/** Tracks that can make sound: audio tracks, and visual tracks holding video clips with audio. */
function audibleTracks(p: Project): Track[] {
  return p.tracks.filter(
    (t) => t.kind === 'audio' || Object.values(p.clips).some((c) => c.trackId === t.id && c.type === 'video' && !c.audioDetached && p.media[c.mediaId]?.hasAudio)
  )
}

function LevelBar({ read, label }: { read: () => number[] | null; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const held: number[] = []
    const draw = () => {
      const el = ref.current
      const lv = read()
      if (el) {
        const bars = el.children
        for (let i = 0; i < bars.length; i++) {
          const v = lv ? meterFrac(lv[i] ?? 0) : 0
          held[i] = Math.max(v, (held[i] ?? 0) - 0.02)
          ;(bars[i] as HTMLElement).style.setProperty('--level', String(held[i]))
        }
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [read])
  const n = label === 'stereo' ? 2 : 1
  return (
    <div className="mixer__meter" ref={ref} aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="mixer__meter-bar" />
      ))}
    </div>
  )
}

function Fader({ value, onChange, label, testId }: { value: number; onChange: (gain: number, key: string) => void; label: string; testId?: string }) {
  const key = useRef('')
  const db = toDb(value)
  return (
    <div className="mixer__fader">
      <input
        type="range"
        min={MIN_DB}
        max={MAX_DB}
        step={0.5}
        value={db}
        aria-label={label}
        data-testid={testId}
        onPointerDown={() => (key.current = `fader-${++gesture}`)}
        onKeyDown={() => (key.current = `fader-${++gesture}`)}
        onChange={(e) => onChange(fromDb(Number(e.target.value)), key.current || `fader-${++gesture}`)}
        onDoubleClick={() => onChange(1, `fader-${++gesture}`)}
      />
      <span className="mixer__db mono">{fmtDb(db)}</span>
    </div>
  )
}

function setTrack(track: Track, label: string, patch: Partial<Track>, key?: string) {
  const r = editorStore.getState().apply(label, (p) => updateTrack(p, track.id, patch), key ? { mergeKey: key } : {})
  if (!r.ok) toast(r.error, 'error')
}

function MixerPanel({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project)
  const tracks = audibleTracks(project)
  const ducking = project.settings.ducking ?? DEFAULT_DUCKING
  const hasVoice = project.tracks.some((t) => t.voiceover)
  return (
    <div className="mixer" role="dialog" aria-label="Audio mixer" data-testid="mixer">
      <div className="mixer__header">
        <span>Mixer</span>
        <IconButton icon={<X size={13} />} label="Close mixer" onClick={onClose} />
      </div>
      <div className="mixer__row mixer__row--master">
        <span className="mixer__name">Master</span>
        <Fader
          value={project.settings.masterVolume}
          label="Master volume"
          testId="master-volume"
          onChange={(g, k) => editorStore.getState().apply('Master volume', (p) => void (p.settings.masterVolume = g), { mergeKey: k })}
        />
        <LevelBar label="stereo" read={readMaster} />
      </div>
      {tracks.length === 0 && <p className="library-note">Add audio or video with sound to the timeline.</p>}
      {tracks.map((t) => (
        <TrackRow key={t.id} track={t} />
      ))}
      {hasVoice && (
        <>
          <label className="mixer__duck">
            <span>Ducking depth</span>
            <input
              type="range"
              min={-30}
              max={-3}
              step={1}
              value={ducking.amountDb}
              aria-label="Ducking depth"
              data-testid="ducking-depth"
              onChange={(e) =>
                editorStore.getState().apply('Ducking depth', (p) => void (p.settings.ducking = { ...ducking, amountDb: Number(e.target.value) }), { mergeKey: 'ducking-depth' })
              }
            />
            <span className="mono">{ducking.amountDb} dB</span>
          </label>
          {/* AU-022: how fast music dips before speech and comes back after it. */}
          <label className="mixer__duck">
            <span>Ducking attack</span>
            <input
              type="range"
              min={0}
              max={2000}
              step={50}
              value={Math.round(ducking.attack / 1000)}
              aria-label="Ducking attack"
              data-testid="ducking-attack"
              onChange={(e) =>
                editorStore.getState().apply('Ducking attack', (p) => void (p.settings.ducking = { ...ducking, attack: Number(e.target.value) * 1000 }), { mergeKey: 'ducking-attack' })
              }
            />
            <span className="mono">{Math.round(ducking.attack / 1000)} ms</span>
          </label>
          <label className="mixer__duck">
            <span>Ducking release</span>
            <input
              type="range"
              min={0}
              max={3000}
              step={50}
              value={Math.round(ducking.release / 1000)}
              aria-label="Ducking release"
              data-testid="ducking-release"
              onChange={(e) =>
                editorStore.getState().apply('Ducking release', (p) => void (p.settings.ducking = { ...ducking, release: Number(e.target.value) * 1000 }), { mergeKey: 'ducking-release' })
              }
            />
            <span className="mono">{Math.round(ducking.release / 1000)} ms</span>
          </label>
        </>
      )}
    </div>
  )
}

const readMaster = () => {
  const l = playback.levels()
  return l ? l.peak : null
}

function TrackRow({ track }: { track: Track }) {
  const [read] = useState(() => () => {
    const l = playback.trackLevel(track.id)
    return l ? [l.peak] : null
  })
  return (
    <div className="mixer__row" data-track-id={track.id}>
      <span className="mixer__name" title={track.name}>
        {track.voiceover && <Mic size={11} />} {track.name}
      </span>
      <div className="mixer__buttons">
        <button type="button" className={`mixer__btn${track.muted ? ' is-on is-mute' : ''}`} aria-pressed={track.muted} data-tooltip="Mute track" onClick={() => setTrack(track, track.muted ? 'Unmute track' : 'Mute track', { muted: !track.muted })}>
          M
        </button>
        <button type="button" className={`mixer__btn${track.solo ? ' is-on is-solo' : ''}`} aria-pressed={track.solo} data-tooltip="Solo track" onClick={() => setTrack(track, track.solo ? 'Unsolo track' : 'Solo track', { solo: !track.solo })}>
          S
        </button>
        {track.kind === 'audio' && (
          <button
            type="button"
            className={`mixer__btn${track.voiceover ? ' is-on' : ''}`}
            aria-pressed={!!track.voiceover}
            data-tooltip="Voice-over track (ducks clips set to lower during voice-over)"
            onClick={() => setTrack(track, track.voiceover ? 'Unmark voice-over track' : 'Mark voice-over track', { voiceover: !track.voiceover })}
          >
            V
          </button>
        )}
      </div>
      <Fader value={track.volume} label={`${track.name} volume`} onChange={(g, k) => setTrack(track, 'Track volume', { volume: g }, k)} />
      <LevelBar label="mono" read={read} />
    </div>
  )
}

export function MixerButton() {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', down)
    return () => window.removeEventListener('pointerdown', down)
  }, [open])
  return (
    <div className="mixer-anchor" ref={wrap}>
      <IconButton icon={<SlidersVertical size={14} />} label="Audio mixer" active={open} onClick={() => setOpen((v) => !v)} />
      {open && <MixerPanel onClose={() => setOpen(false)} />}
    </div>
  )
}
