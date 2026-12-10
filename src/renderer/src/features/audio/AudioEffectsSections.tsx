/**
 * Properties sections for an audible clip's sound effects:
 *  - Voice changer (AU-023 / AU-024): a preset (or None) with pitch, timbre
 *    and intensity. Stored on the clip (`audio.voiceEffect`) and baked into a
 *    cached processed copy of the audio by main, so it can be switched or
 *    removed any time and sounds the same in preview and export.
 *  - Audio effects (AU-061): filter (keyframable cutoff), echo, reverb and
 *    distortion with a keyframable wet mix, run live in the mix graph.
 */
import '../../styles/audioTools.css'
import { useEffect, useRef, useState } from 'react'
import { VOICE_EFFECTS, VOICE_PITCH_RANGE, normalizeVoiceEffect } from '@core/audio/voiceEffects'
import { AUDIO_FX_PRESETS, FX_MAX_CUTOFF, FX_MAX_DECAY, FX_MAX_DELAY, FX_MIN_CUTOFF, fxCutoffAt, fxMixAt, normalizeAudioFx } from '@core/audio/audioFx'
import type { AudibleClip, AudioFx, Id, Project, VoiceEffect } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { setAnimatedValue } from '../keyframes/AnimatedField'
import { KeyframeButton } from '../keyframes/KeyframeButton'
import { clipLocal } from '../keyframes/keyframeState'

const once = () => `afx-${Date.now()}-${Math.random()}`

function update(id: Id, label: string, key: string, fn: (c: AudibleClip, p: Project) => void): void {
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

/** Set (or clear with null) the voice effect of clips. Used by the AI tab too. */
export function setVoiceEffect(ids: readonly Id[], effect: VoiceEffect | null, label: string, mergeKey = once()): boolean {
  const v = effect ? normalizeVoiceEffect(effect) : null
  const r = editorStore.getState().apply(
    label,
    (p) => {
      let n = 0
      for (const id of ids) {
        const c = p.clips[id]
        if (!c || (c.type !== 'audio' && c.type !== 'video')) continue
        c.audio.voiceEffect = v
        n++
      }
      if (!n) throw new Error('Select a clip with sound')
    },
    { mergeKey }
  )
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

/**
 * Slider whose value commits after the user pauses (debounced), so dragging
 * doesn't start an audio re-render for every pixel. One undo step per drag.
 */
function DebouncedSlider({ label, value, min, max, step, format, onCommit, testId }: { label: string; value: number; min: number; max: number; step: number; format(v: number): string; onCommit(v: number, key: string): void; testId?: string }) {
  const [draft, setDraft] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const key = useRef(once())
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])
  const shown = draft ?? value
  const flush = (v: number) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    onCommit(v, key.current)
    setDraft(null)
  }
  return (
    <label className="audio-props__row">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        aria-label={label}
        data-testid={testId}
        onPointerDown={() => (key.current = once())}
        onChange={(e) => {
          const v = Number(e.target.value)
          setDraft(v)
          if (timer.current) clearTimeout(timer.current)
          timer.current = setTimeout(() => flush(v), 300)
        }}
        onPointerUp={() => draft != null && flush(draft)}
      />
      <span className="mono">{format(shown)}</span>
    </label>
  )
}

export function VoiceChangerSection({ clip }: { clip: AudibleClip }) {
  const v = normalizeVoiceEffect(clip.audio.voiceEffect)
  const set = (patch: Partial<VoiceEffect>, label: string, key: string) => {
    if (!v) return
    setVoiceEffect([clip.id], { ...v, ...patch }, label, key)
  }
  return (
    <div className="prop-section audio-props" data-testid="voice-changer">
      <div className="prop-section__title prop-row">
        Voice changer
        <select
          aria-label="Voice effect"
          data-testid="voice-effect-select"
          value={v?.preset ?? ''}
          onChange={(e) => {
            const id = e.target.value
            const def = VOICE_EFFECTS.find((d) => d.id === id)
            setVoiceEffect([clip.id], def ? { preset: id, pitch: v?.pitch ?? 0, timbre: v?.timbre ?? 0, intensity: v?.intensity ?? 1 } : null, def ? `Voice: ${def.label}` : 'Remove voice effect')
          }}
        >
          <option value="">None</option>
          {VOICE_EFFECTS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </select>
      </div>
      {v ? (
        <>
          <DebouncedSlider label="Pitch" testId="voice-pitch" value={v.pitch} min={-VOICE_PITCH_RANGE} max={VOICE_PITCH_RANGE} step={0.5} format={(x) => `${x > 0 ? '+' : ''}${x} st`} onCommit={(x, k) => set({ pitch: x }, 'Voice pitch', k)} />
          <DebouncedSlider label="Timbre" testId="voice-timbre" value={Math.round(v.timbre * 100)} min={-100} max={100} step={5} format={(x) => `${x > 0 ? '+' : ''}${x}`} onCommit={(x, k) => set({ timbre: x / 100 }, 'Voice timbre', k)} />
          <DebouncedSlider label="Intensity" testId="voice-intensity" value={Math.round(v.intensity * 100)} min={0} max={100} step={5} format={(x) => `${x}%`} onCommit={(x, k) => set({ intensity: x / 100 }, 'Voice intensity', k)} />
          <p className="library-note">Plays live on the timeline. Pick None to get the original voice back.</p>
        </>
      ) : (
        <p className="library-note">Change how this clip sounds: higher, deeper, robot, radio, cave… The original file is never changed.</p>
      )}
    </div>
  )
}

function setFx(clip: AudibleClip, label: string, key: string, fn: (fx: AudioFx) => void): void {
  update(clip.id, label, key, (c) => {
    const fx: AudioFx = { ...(c.audio.fx ?? {}) }
    fn(fx)
    const n = normalizeAudioFx(fx)
    c.audio.fx = n
    if (!n?.filter) delete c.keyframes['audio.fx.filter.cutoff']
    if (!n) delete c.keyframes['audio.fx.mix']
  })
}

const pct = (x: number) => `${Math.round(x * 100)}%`

export function AudioFxSection({ clip }: { clip: AudibleClip }) {
  const playhead = useEditor((s) => s.playhead)
  const { local } = clipLocal(clip, playhead)
  const fx = clip.audio.fx ?? null
  const key = useRef(once())
  const slider = (label: string, value: number, min: number, max: number, step: number, fmt: (v: number) => string, apply: (fx: AudioFx, v: number) => void, testId?: string) => (
    <label className="audio-props__row">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        data-testid={testId}
        onPointerDown={() => (key.current = once())}
        onChange={(e) => setFx(clip, label, key.current, (f) => apply(f, Number(e.target.value)))}
      />
      <span className="mono">{fmt(value)}</span>
    </label>
  )
  return (
    <div className="prop-section audio-props" data-testid="audio-fx">
      <div className="prop-section__title prop-row">
        Audio effects
        <select
          aria-label="Audio effect preset"
          data-testid="audio-fx-preset"
          value=""
          onChange={(e) => {
            const id = e.target.value
            if (id === 'none') return setFx(clip, 'Remove audio effects', once(), (f) => void Object.keys(f).forEach((k) => delete f[k as keyof AudioFx]))
            const pre = AUDIO_FX_PRESETS.find((x) => x.id === id)
            if (pre) setFx(clip, `Audio effect: ${pre.label}`, once(), (f) => Object.assign(f, structuredClone(pre.fx)))
          }}
        >
          <option value="" disabled>
            Add…
          </option>
          {AUDIO_FX_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {fx && <option value="none">Remove all</option>}
        </select>
      </div>
      <label className="audio-props__row">
        <span>Filter</span>
        <select
          aria-label="Filter type"
          data-testid="fx-filter-type"
          value={fx?.filter?.type ?? ''}
          onChange={(e) => {
            const t = e.target.value as 'lowpass' | 'highpass' | 'bandpass' | ''
            setFx(clip, t ? 'Audio filter' : 'Remove audio filter', once(), (f) => {
              f.filter = t ? { type: t, cutoff: f.filter?.cutoff ?? (t === 'lowpass' ? 500 : t === 'highpass' ? 1200 : 1700), resonance: f.filter?.resonance ?? 0.8 } : null
            })
          }}
        >
          <option value="">Off</option>
          <option value="lowpass">Low-pass (muffled)</option>
          <option value="highpass">High-pass (thin)</option>
          <option value="bandpass">Band-pass (phone / radio)</option>
        </select>
        <span />
      </label>
      {fx?.filter && (
        <>
          <div className="kf-field">
            <NumberField
              label="Cutoff"
              value={Math.round(fxCutoffAt(clip, local))}
              precision={0}
              step={50}
              min={FX_MIN_CUTOFF}
              max={FX_MAX_CUTOFF}
              suffix="Hz"
              onChange={(v, k) => setAnimatedValue(clip.id, 'Filter cutoff', 'audio.fx.filter.cutoff', Math.max(FX_MIN_CUTOFF, Math.min(FX_MAX_CUTOFF, Math.round(v))), k)}
            />
            <KeyframeButton clip={clip} paths={['audio.fx.filter.cutoff']} label="Filter cutoff" nav={false} />
          </div>
          {slider('Resonance', fx.filter.resonance, 0.3, 8, 0.1, (v) => v.toFixed(1), (f, v) => f.filter && (f.filter.resonance = v))}
        </>
      )}
      <label className="prop-check">
        <input type="checkbox" data-testid="fx-echo" checked={!!fx?.echo} onChange={(e) => setFx(clip, e.target.checked ? 'Echo' : 'Remove echo', once(), (f) => void (f.echo = e.target.checked ? { delay: 0.3, feedback: 0.4, mix: 0.4 } : null))} />
        Echo
      </label>
      {fx?.echo && (
        <>
          {slider('Delay', fx.echo.delay, 0.02, FX_MAX_DELAY, 0.01, (v) => `${Math.round(v * 1000)} ms`, (f, v) => f.echo && (f.echo.delay = v))}
          {slider('Repeats', fx.echo.feedback, 0, 0.9, 0.05, pct, (f, v) => f.echo && (f.echo.feedback = v))}
          {slider('Level', fx.echo.mix, 0, 1, 0.05, pct, (f, v) => f.echo && (f.echo.mix = v))}
        </>
      )}
      <label className="prop-check">
        <input type="checkbox" data-testid="fx-reverb" checked={!!fx?.reverb} onChange={(e) => setFx(clip, e.target.checked ? 'Reverb' : 'Remove reverb', once(), (f) => void (f.reverb = e.target.checked ? { decay: 1.5, mix: 0.35 } : null))} />
        Reverb
      </label>
      {fx?.reverb && (
        <>
          {slider('Size', fx.reverb.decay, 0.2, FX_MAX_DECAY, 0.1, (v) => `${v.toFixed(1)} s`, (f, v) => f.reverb && (f.reverb.decay = v))}
          {slider('Level', fx.reverb.mix, 0, 1, 0.05, pct, (f, v) => f.reverb && (f.reverb.mix = v))}
        </>
      )}
      <label className="prop-check">
        <input type="checkbox" data-testid="fx-distortion" checked={!!fx?.distortion} onChange={(e) => setFx(clip, e.target.checked ? 'Distortion' : 'Remove distortion', once(), (f) => void (f.distortion = e.target.checked ? { drive: 0.5, mix: 0.7 } : null))} />
        Distortion
      </label>
      {fx?.distortion && (
        <>
          {slider('Drive', fx.distortion.drive, 0, 1, 0.05, pct, (f, v) => f.distortion && (f.distortion.drive = v))}
          {slider('Level', fx.distortion.mix, 0, 1, 0.05, pct, (f, v) => f.distortion && (f.distortion.mix = v))}
        </>
      )}
      {fx && (fx.echo || fx.reverb || fx.distortion) && (
        <div className="kf-field">
          <NumberField label="Effect mix" value={Math.round(fxMixAt(clip, local) * 100)} precision={0} step={5} min={0} max={100} suffix="%" onChange={(v, k) => setAnimatedValue(clip.id, 'Effect mix', 'audio.fx.mix', Math.max(0, Math.min(1, v / 100)), k)} />
          <KeyframeButton clip={clip} paths={['audio.fx.mix']} label="Effect mix" nav={false} />
        </div>
      )}
      {!fx && <p className="library-note">Muffle the music behind a scene, make a voice sound like a phone call, add echo or a room. Keyframe the cutoff for a sweep.</p>}
    </div>
  )
}
