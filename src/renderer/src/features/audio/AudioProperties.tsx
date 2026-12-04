/**
 * Audio section of the properties panel for audio clips and video clips with
 * sound: volume (+ keyframes), fades, reverse, separate audio, voice-over /
 * auto-ducking, loudness normalization, noise reduction and a 5-band EQ.
 */
import '../../styles/audio.css'
import { Diamond, Loader2, Unlink, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DEFAULT_NORMALIZE_TARGET, NORMALIZE_TARGETS, findLoudness, normalizeGainDb } from '@core/audio/loudness'
import { EQ_LAYOUT, EQ_MAX_DB, EQ_PRESETS, eqFromGains, eqGains, eqPreset } from '@core/audio/eq'
import { dbToGain, gainToDb } from '@core/audio/ducking'
import { restoreAudio, separateAudio } from '@core/audio/operations'
import { evaluateProperty, removeKeyframe, setPath, upsertKeyframe } from '@core/model/keyframes'
import type { AudibleClip, Clip, Id, Project } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { exportAudioPath } from '../preview/render/mediaSource'
import { clipNeedsLoudness, measureClip } from './normalize'
import { pcmStore } from './pcmStore'

const MIN_DB = -60
const MAX_DB = 12

function update(id: Id, label: string, key: string, fn: (c: AudibleClip, p: Project) => void) {
  const r = editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c && (c.type === 'audio' || c.type === 'video')) fn(c, p)
    },
    { mergeKey: key }
  )
  if (!r.ok) toast(r.error, 'error')
}

const once = () => `audio-${Date.now()}-${Math.random()}`

function volumeToDb(v: number): number {
  return v <= dbToGain(MIN_DB) ? MIN_DB : Math.round(gainToDb(v) * 10) / 10
}
function dbToVolume(db: number): number {
  return db <= MIN_DB ? 0 : Math.min(4, dbToGain(db))
}

/** Set volume; when volume is keyframed, add/replace a keyframe at the playhead instead. */
function setVolume(c: Clip, value: number, local: number) {
  const keys = c.keyframes['audio.volume']
  if (keys?.length) upsertKeyframe(c.keyframes, 'audio.volume', local, value)
  else setPath(c, 'audio.volume', value)
}

export function AudioProperties({ clip, project }: { clip: AudibleClip; project: Project }) {
  const playhead = useEditor((s) => s.playhead)
  const local = Math.max(0, Math.min(clip.duration, playhead - clip.start))
  const volume = evaluateProperty(clip, 'audio.volume', local) ?? clip.audio.volume
  const volKeys = clip.keyframes['audio.volume'] ?? []
  const keyHere = volKeys.find((k) => Math.abs(k.time - local) <= 1000)
  const track = project.tracks.find((t) => t.id === clip.trackId)
  const media = project.media[clip.mediaId]
  const hasOwnAudio = clip.type === 'audio' || (!!media?.hasAudio && !clip.audioDetached && !clip.freezeFrame)
  const maxFade = Math.round(clip.duration / 1000) / 1000
  const a = clip.audio

  // Keep the loudness measurement in step with trims / denoise changes.
  const stale = clipNeedsLoudness(project, clip)
  const loudness = findLoudness(media, clip)
  const [analyzing, setAnalyzing] = useState(false)
  useEffect(() => {
    if (!stale || !hasOwnAudio || !media || media.missing) return
    const t = setTimeout(() => {
      setAnalyzing(true)
      measureClip(media, clip)
        .catch((e) => toast(`Loudness analysis failed: ${e instanceof Error ? e.message : e}`, 'error'))
        .finally(() => setAnalyzing(false))
    }, 400)
    return () => clearTimeout(t)
  }, [stale, clip.id, clip.sourceIn, clip.duration, clip.speed, a.denoise.enabled, a.denoise.strength, a.normalizeLufs, hasOwnAudio])

  // Noise reduction renders a processed copy of the audio once; show progress until it's ready.
  const [denoising, setDenoising] = useState(false)
  useEffect(() => {
    if (!a.denoise.enabled || !media) return
    const path = exportAudioPath(media)
    const proc = { denoise: Math.round(a.denoise.strength * 100) / 100 }
    if (pcmStore.infoNow(path, proc) !== undefined) return
    let live = true
    setDenoising(true)
    void pcmStore.info(path, proc).finally(() => live && setDenoising(false))
    return () => {
      live = false
    }
  }, [a.denoise.enabled, a.denoise.strength, media])

  if (clip.type === 'video' && !hasOwnAudio) {
    return (
      <div className="prop-section audio-props">
        <div className="prop-section__title">Audio</div>
        {clip.audioDetached && media?.hasAudio ? (
          <div className="prop-row">
            <span className="library-note">Audio is separated onto an audio track.</span>
            <button type="button" className="btn" onClick={() => update(clip.id, 'Restore audio', once(), (_c, p) => restoreAudio(p, clip.id))}>
              <Undo2 size={13} /> Restore audio
            </button>
          </div>
        ) : (
          <p className="library-note">This clip has no audio.</p>
        )}
      </div>
    )
  }

  const gains = eqGains(a.eq)
  const normDb = normalizeGainDb(a.normalizeLufs, loudness)

  return (
    <>
      <div className="prop-section audio-props" data-testid="audio-props">
        <div className="prop-section__title">Audio</div>
        <div className="prop-row">
          <NumberField
            label="Volume"
            value={volumeToDb(volume)}
            precision={1}
            step={0.5}
            min={MIN_DB}
            max={MAX_DB}
            suffix="dB"
            onChange={(v, k) => update(clip.id, 'Volume', k, (c) => setVolume(c, dbToVolume(v), local))}
          />
          <IconButton
            icon={<Diamond size={13} fill={keyHere ? 'currentColor' : 'none'} />}
            label={keyHere ? 'Remove volume keyframe' : 'Add volume keyframe at playhead'}
            active={volKeys.length > 0}
            onClick={() =>
              update(clip.id, keyHere ? 'Remove volume keyframe' : 'Add volume keyframe', once(), (c) => {
                if (keyHere) removeKeyframe(c.keyframes, 'audio.volume', keyHere.id)
                else upsertKeyframe(c.keyframes, 'audio.volume', local, volume)
              })
            }
          />
        </div>
        <input
          type="range"
          className="audio-props__slider"
          aria-label="Clip volume"
          min={MIN_DB}
          max={MAX_DB}
          step={0.5}
          value={volumeToDb(volume)}
          onChange={(e) => update(clip.id, 'Volume', `vol-slider-${clip.id}`, (c) => setVolume(c, dbToVolume(Number(e.target.value)), local))}
        />
        <div className="prop-grid">
          <NumberField label="Fade in" value={a.fadeIn / 1e6} precision={2} step={0.05} min={0} max={maxFade} suffix="s" onChange={(v, k) => update(clip.id, 'Fade in', k, (c) => void (c.audio.fadeIn = Math.round(v * 1e6)))} />
          <NumberField label="Fade out" value={a.fadeOut / 1e6} precision={2} step={0.05} min={0} max={maxFade} suffix="s" onChange={(v, k) => update(clip.id, 'Fade out', k, (c) => void (c.audio.fadeOut = Math.round(v * 1e6)))} />
        </div>
        <label className="prop-check">
          <input type="checkbox" checked={a.muted} onChange={(e) => update(clip.id, e.target.checked ? 'Mute clip' : 'Unmute clip', once(), (c) => void (c.audio.muted = e.target.checked))} />
          Mute clip
        </label>
        {clip.type === 'audio' && (
          <label className="prop-check">
            <input type="checkbox" checked={clip.reverse} onChange={(e) => update(clip.id, e.target.checked ? 'Reverse audio' : 'Play forward', once(), (c) => void (c.reverse = e.target.checked))} />
            Reverse
          </label>
        )}
        {clip.type === 'video' && (
          <button type="button" className="btn" data-testid="separate-audio" onClick={() => update(clip.id, 'Separate audio', once(), (_c, p) => void separateAudio(p, clip.id))}>
            <Unlink size={13} /> Separate audio
          </button>
        )}
      </div>

      <div className="prop-section audio-props">
        <div className="prop-section__title">Voice-over and ducking</div>
        {track?.kind === 'audio' && (
          <label className="prop-check" data-tooltip="Clips on voice-over tracks lower other clips that have ducking on">
            <input
              type="checkbox"
              checked={!!track.voiceover}
              onChange={(e) =>
                editorStore.getState().apply(e.target.checked ? 'Mark voice-over track' : 'Unmark voice-over track', (p) => {
                  const t = p.tracks.find((x) => x.id === track.id)
                  if (t) t.voiceover = e.target.checked
                })
              }
            />
            Track is a voice-over track
          </label>
        )}
        <label className="prop-check">
          <input
            type="checkbox"
            data-testid="duck-toggle"
            checked={a.duckUnderVoice}
            disabled={!!track?.voiceover}
            onChange={(e) => update(clip.id, e.target.checked ? 'Auto-duck under voice-over' : 'Stop ducking', once(), (c) => void (c.audio.duckUnderVoice = e.target.checked))}
          />
          Lower automatically during voice-over
        </label>
      </div>

      <div className="prop-section audio-props">
        <div className="prop-section__title">Enhance</div>
        <label className="prop-check">
          <input
            type="checkbox"
            data-testid="normalize-toggle"
            checked={a.normalizeLufs != null}
            onChange={(e) => update(clip.id, e.target.checked ? 'Normalize loudness' : 'Stop normalizing', once(), (c) => void (c.audio.normalizeLufs = e.target.checked ? DEFAULT_NORMALIZE_TARGET : null))}
          />
          Normalize loudness
          {a.normalizeLufs != null && (
            <select
              value={a.normalizeLufs}
              aria-label="Loudness target"
              onChange={(e) => update(clip.id, 'Loudness target', once(), (c) => void (c.audio.normalizeLufs = Number(e.target.value)))}
            >
              {NORMALIZE_TARGETS.map((t) => (
                <option key={t.lufs} value={t.lufs}>
                  {t.label}
                </option>
              ))}
            </select>
          )}
        </label>
        {a.normalizeLufs != null && (
          <span className="library-note" data-testid="normalize-status">
            {analyzing || stale ? (
              <>
                <Loader2 size={11} className="spin" /> Measuring loudness…
              </>
            ) : loudness?.lufs == null ? (
              'Clip is silent'
            ) : (
              `Measured ${loudness.lufs.toFixed(1)} LUFS, gain ${normDb >= 0 ? '+' : ''}${normDb.toFixed(1)} dB`
            )}
          </span>
        )}
        <label className="prop-check">
          <input
            type="checkbox"
            data-testid="denoise-toggle"
            checked={a.denoise.enabled}
            onChange={(e) => update(clip.id, e.target.checked ? 'Reduce noise' : 'Stop reducing noise', once(), (c) => void (c.audio.denoise.enabled = e.target.checked))}
          />
          Reduce noise
          {denoising && <Loader2 size={11} className="spin" aria-label="Processing" />}
        </label>
        {a.denoise.enabled && (
          <label className="audio-props__row">
            <span>Strength</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={a.denoise.strength}
              aria-label="Noise reduction strength"
              onChange={(e) => update(clip.id, 'Noise reduction strength', `dn-${clip.id}`, (c) => void (c.audio.denoise.strength = Number(e.target.value)))}
            />
            <span className="mono">{Math.round(a.denoise.strength * 100)}%</span>
          </label>
        )}
      </div>

      <div className="prop-section audio-props">
        <div className="prop-section__title prop-row">
          Equalizer
          <select
            value={a.eqPreset && EQ_PRESETS[a.eqPreset] ? a.eqPreset : a.eq.length ? 'custom' : 'flat'}
            aria-label="EQ preset"
            onChange={(e) =>
              update(clip.id, 'EQ preset', once(), (c) => {
                c.audio.eq = eqPreset(e.target.value)
                c.audio.eqPreset = e.target.value
              })
            }
          >
            {Object.entries(EQ_PRESETS).map(([id, p]) => (
              <option key={id} value={id}>
                {p.label}
              </option>
            ))}
            {!(a.eqPreset && EQ_PRESETS[a.eqPreset]) && a.eq.length > 0 && <option value="custom">Custom</option>}
          </select>
        </div>
        <div className="eq">
          {EQ_LAYOUT.map((band, i) => (
            <label key={band.label} className="eq__band">
              <span className="eq__value mono">{gains[i] > 0 ? '+' : ''}{gains[i].toFixed(0)}</span>
              <input
                type="range"
                className="eq__slider"
                min={-EQ_MAX_DB}
                max={EQ_MAX_DB}
                step={0.5}
                value={gains[i]}
                aria-label={`EQ ${band.label} Hz`}
                onChange={(e) =>
                  update(clip.id, 'Equalizer', `eq-${clip.id}-${i}`, (c) => {
                    const g = eqGains(c.audio.eq)
                    g[i] = Number(e.target.value)
                    c.audio.eq = g.every((x) => x === 0) ? [] : eqFromGains(g)
                    c.audio.eqPreset = 'custom'
                  })
                }
                onDoubleClick={() =>
                  update(clip.id, 'Equalizer', once(), (c) => {
                    const g = eqGains(c.audio.eq)
                    g[i] = 0
                    c.audio.eq = g.every((x) => x === 0) ? [] : eqFromGains(g)
                    c.audio.eqPreset = 'custom'
                  })
                }
              />
              <span className="eq__label">{band.label}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  )
}
