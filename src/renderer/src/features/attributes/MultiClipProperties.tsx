/**
 * Properties panel for a multi-selection: the sections every selected clip
 * shares (by attribute group, core/timeline/attributes.ts). A value the clips
 * agree on is shown; differing values show "—". Changing a value sets it on
 * all selected clips as ONE undo step (slider drags merge via mergeKey).
 */
import '../../styles/attributes.css'
import { useMemo, useRef } from 'react'
import { ADJUSTMENTS } from '@core/animation/properties'
import { DEFAULT_PRESET_DURATION } from '@core/animation/presets'
import { FILTER_PRESETS, filterPreset, isUserLut } from '@core/effects/filters'
import { MAX_CLIP_GAIN } from '@core/audio/limiter'
import { dbToGain, gainToDb } from '@core/audio/ducking'
import { DEFAULT_NORMALIZE_TARGET } from '@core/audio/loudness'
import { isMediaClip } from '@core/model/queries'
import { setClipSpeed } from '@core/timeline/operations'
import { animatableAt, commonValue, editClips, MIXED, setAnimatableOnClips, sharedGroups, type Mixed } from '@core/timeline/attributes'
import type { AnimationPreset, BlendMode, Clip, Id, Project, TextProps, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { useFonts } from '../text/fonts'
import { userLutName } from '../effects/packs'
import { ColorInput } from '../../ui/ColorInput'

let seq = 0
const once = () => `multi-${++seq}`

function run<R>(label: string, fn: (p: Project) => R, mergeKey?: string): void {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

/** Apply `fn` to every selected clip that has the setting, as one undo step. */
function editAll(ids: readonly Id[], label: string, fn: (c: Clip) => void, accept?: (c: Clip) => boolean, mergeKey?: string): void {
  run(label, (p) => editClips(p, ids, fn, accept), mergeKey)
}

function setAnim(ids: readonly Id[], label: string, path: string, value: number, mergeKey: string): void {
  run(label, (p) => setAnimatableOnClips(p, ids, path, value, editorStore.getState().playhead), mergeKey)
}

const isVisual = (c: Clip): c is VisualClip => c.type !== 'audio'
const num = (v: Mixed<number> | undefined, fallback = 0): number => (typeof v === 'number' ? v : fallback)

function MultiSlider({ label, value, min, max, step, display, onChange, testId }: { label: string; value: Mixed<number> | undefined; min: number; max: number; step: number; display(v: number): string; onChange(v: number, key: string): void; testId?: string }) {
  const key = useRef(once())
  const mixed = value === MIXED
  const v = num(value, (min + max) / 2)
  return (
    <label className={`multi-slider${mixed ? ' multi-slider--mixed' : ''}`}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={v} aria-label={label} data-testid={testId} data-mixed={mixed || undefined} onPointerDown={() => (key.current = once())} onChange={(e) => onChange(Number(e.target.value), key.current)} />
      <span>{mixed ? '—' : display(v)}</span>
    </label>
  )
}

function MultiSelect<T extends string>({ label, value, options, onChange, testId }: { label: string; value: Mixed<T> | undefined; options: readonly (readonly [T, string])[]; onChange(v: T): void; testId?: string }) {
  const mixed = value === MIXED
  return (
    <label className={`num-field${mixed ? ' multi-field--mixed' : ''}`}>
      <span className="num-field__label">{label}</span>
      <select value={mixed || value === undefined ? '' : value} aria-label={label} data-testid={testId} onChange={(e) => e.target.value && onChange(e.target.value as T)}>
        {mixed && <option value="">—</option>}
        {options.map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}

function MultiCheck({ label, value, onChange, testId }: { label: string; value: Mixed<boolean> | undefined; onChange(v: boolean): void; testId?: string }) {
  const mixed = value === MIXED
  return (
    <label className="prop-check">
      <input
        type="checkbox"
        checked={value === true}
        ref={(el) => void (el && (el.indeterminate = mixed))}
        data-testid={testId}
        data-mixed={mixed || undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  )
}

function MultiColor({ label, value, onChange }: { label: string; value: Mixed<string> | undefined; onChange(v: string): void }) {
  const mixed = value === MIXED
  const v = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'
  return (
    <label className={`num-field${mixed ? ' multi-field--mixed' : ''}`}>
      <span className="num-field__label">{label}</span>
      <ColorInput value={v} aria-label={label} onChange={(v: string) => onChange(v)} />
      {mixed && <span className="num-field__suffix">—</span>}
    </label>
  )
}

const BLEND_MODES: [BlendMode, string][] = [
  ['normal', 'Normal'],
  ['multiply', 'Multiply'],
  ['screen', 'Screen'],
  ['overlay', 'Overlay'],
  ['darken', 'Darken'],
  ['lighten', 'Lighten'],
  ['color-dodge', 'Colour dodge'],
  ['color-burn', 'Colour burn'],
  ['hard-light', 'Hard light'],
  ['soft-light', 'Soft light'],
  ['difference', 'Difference'],
  ['exclusion', 'Exclusion'],
  ['add', 'Add']
]

const ANIM: [AnimationPreset, string][] = [
  ['none', 'None'],
  ['fade', 'Fade'],
  ['slide-left', 'Slide left'],
  ['slide-right', 'Slide right'],
  ['slide-up', 'Slide up'],
  ['slide-down', 'Slide down'],
  ['zoom-in', 'Zoom in'],
  ['zoom-out', 'Zoom out']
]

const WEIGHTS: [string, string][] = [
  ['300', 'Light'],
  ['400', 'Regular'],
  ['600', 'Semibold'],
  ['700', 'Bold'],
  ['900', 'Black']
]

function TransformSection({ clips, ids, playhead }: { clips: Clip[]; ids: Id[]; playhead: number }) {
  const at = (path: string) => commonValue(clips, (c) => animatableAt(c, path, playhead))
  const fields: [string, string, number, string, number, number][] = [
    ['visual.transform.x', 'X', 100, '%', -10, 10],
    ['visual.transform.y', 'Y', 100, '%', -10, 10],
    ['visual.transform.scaleX', 'W', 100, '%', 0.01, 100],
    ['visual.transform.scaleY', 'H', 100, '%', 0.01, 100],
    ['visual.transform.rotation', 'Rotate', 1, '°', -36000, 36000]
  ]
  return (
    <div className="prop-section" data-testid="multi-transform">
      <div className="prop-section__title">Transform</div>
      <div className="prop-grid">
        {fields.map(([path, label, scale, suffix, min, max]) => {
          const v = at(path)
          return <NumberField key={path} label={label} value={num(v)} mixed={v === MIXED} displayScale={scale} precision={scale === 1 ? 1 : 0} suffix={suffix} min={min} max={max} onChange={(x, k) => setAnim(ids, label === 'X' || label === 'Y' ? 'Move' : label === 'Rotate' ? 'Rotate' : 'Scale', path, x, k)} />
        })}
      </div>
    </div>
  )
}

function BlendSection({ clips, ids, playhead }: { clips: Clip[]; ids: Id[]; playhead: number }) {
  const opacity = commonValue(clips, (c) => animatableAt(c, 'visual.opacity', playhead) ?? 1)
  const blend = commonValue(clips, (c) => (isVisual(c) ? c.visual.blendMode : 'normal'))
  return (
    <div className="prop-section" data-testid="multi-blend">
      <div className="prop-section__title">Layer</div>
      <MultiSlider label="Opacity" value={opacity} min={0} max={1} step={0.01} display={(v) => `${Math.round(v * 100)}%`} testId="multi-opacity" onChange={(v, k) => setAnim(ids, 'Opacity', 'visual.opacity', v, k)} />
      <MultiSelect label="Blend" value={blend} options={BLEND_MODES} testId="multi-blend-mode" onChange={(m) => editAll(ids, 'Blend mode', (c) => isVisual(c) && void (c.visual.blendMode = m), isVisual)} />
    </div>
  )
}

function AdjustSection({ clips, ids, playhead }: { clips: Clip[]; ids: Id[]; playhead: number }) {
  return (
    <div className="prop-section" data-testid="multi-adjust">
      <div className="prop-section__title">Adjust</div>
      {ADJUSTMENTS.map((a) => {
        const path = `visual.adjustments.${a.key}`
        return (
          <MultiSlider
            key={a.key}
            label={a.label}
            value={commonValue(clips, (c) => animatableAt(c, path, playhead) ?? 0)}
            min={a.min}
            max={a.max}
            step={0.01}
            display={(v) => `${Math.round(v * 100)}`}
            testId={`multi-adjust-${a.key}`}
            onChange={(v, k) => setAnim(ids, a.label, path, v, k)}
          />
        )
      })}
    </div>
  )
}

function FilterSection({ clips, ids }: { clips: Clip[]; ids: Id[] }) {
  const preset = commonValue(clips, (c) => (isVisual(c) ? (c.visual.filter?.presetId ?? 'none') : 'none'))
  const intensity = commonValue(
    clips.filter((c) => isVisual(c) && c.visual.filter),
    (c) => (c as VisualClip).visual.filter!.intensity
  )
  const user = [...new Set(clips.flatMap((c) => (isVisual(c) && c.visual.filter && isUserLut(c.visual.filter.presetId) ? [c.visual.filter.presetId] : [])))]
  const options: [string, string][] = [['none', 'None'], ...FILTER_PRESETS.map((f) => [f.id, f.name] as [string, string]), ...user.map((u) => [u, userLutName(u)] as [string, string])]
  return (
    <div className="prop-section" data-testid="multi-filter">
      <div className="prop-section__title">Filter</div>
      <MultiSelect
        label="Filter"
        value={preset}
        options={options}
        testId="multi-filter-preset"
        onChange={(id) =>
          editAll(ids, id === 'none' ? 'Remove filter' : `Filter: ${filterPreset(id)?.name ?? id}`, (c) => {
            if (!isVisual(c)) return
            c.visual.filter = id === 'none' ? null : { presetId: id, intensity: c.visual.filter?.intensity ?? 0.8 }
          }, isVisual)
        }
      />
      {intensity !== undefined && (
        <MultiSlider
          label="Intensity"
          value={intensity}
          min={0}
          max={1}
          step={0.01}
          display={(v) => `${Math.round(v * 100)}%`}
          testId="multi-filter-intensity"
          onChange={(v, k) => editAll(ids, 'Filter intensity', (c) => isVisual(c) && c.visual.filter && void (c.visual.filter.intensity = v), (c) => isVisual(c) && !!c.visual.filter, k)}
        />
      )}
    </div>
  )
}

function AnimationSection({ clips, ids }: { clips: Clip[]; ids: Id[] }) {
  const row = (which: 'animationIn' | 'animationOut', label: string) => (
    <MultiSelect
      label={label}
      value={commonValue(clips, (c) => (isVisual(c) ? (c.visual[which]?.preset ?? 'none') : 'none'))}
      options={ANIM}
      testId={`multi-${which}`}
      onChange={(preset) =>
        editAll(ids, `${label} animation`, (c) => {
          if (!isVisual(c)) return
          const cur = c.visual[which]
          c.visual[which] = preset === 'none' ? null : { preset, duration: Math.max(1, Math.min(cur?.duration ?? DEFAULT_PRESET_DURATION, Math.floor(c.duration / 2))) }
        }, isVisual)
      }
    />
  )
  return (
    <div className="prop-section" data-testid="multi-animation">
      <div className="prop-section__title">Animation</div>
      {row('animationIn', 'In')}
      {row('animationOut', 'Out')}
    </div>
  )
}

function SpeedSection({ clips, ids }: { clips: Clip[]; ids: Id[] }) {
  const speed = commonValue(clips, (c) => (isMediaClip(c) ? c.speed : 1))
  return (
    <div className="prop-section" data-testid="multi-speed">
      <div className="prop-section__title">Speed</div>
      <div className="prop-grid">
        <NumberField
          label="Speed"
          value={num(speed, 1)}
          mixed={speed === MIXED}
          precision={2}
          step={0.05}
          min={0.1}
          max={100}
          suffix="×"
          onChange={(v, k) => run('Speed', (p) => editClips(p, ids, (c) => setClipSpeed(p, c.id, v), (c) => isMediaClip(c) && !(c.type === 'video' && c.freezeFrame)), k)}
        />
      </div>
    </div>
  )
}

const MIN_DB = -60
function AudioSection({ clips, ids, playhead }: { clips: Clip[]; ids: Id[]; playhead: number }) {
  const aud = (f: (a: Extract<Clip, { audio: unknown }>['audio']) => unknown) => commonValue(clips, (c) => ('audio' in c ? f(c.audio) : undefined))
  const vol = commonValue(clips, (c) => animatableAt(c, 'audio.volume', playhead) ?? 1)
  const db = typeof vol === 'number' ? (vol <= dbToGain(MIN_DB) ? MIN_DB : Math.round(gainToDb(vol) * 10) / 10) : vol
  const isAud = (c: Clip) => c.type === 'audio' || c.type === 'video'
  const editAudio = (label: string, fn: (a: Extract<Clip, { audio: unknown }>['audio']) => void, key?: string) => editAll(ids, label, (c) => 'audio' in c && fn(c.audio), isAud, key)
  const fadeIn = aud((a) => a.fadeIn) as Mixed<number> | undefined
  const fadeOut = aud((a) => a.fadeOut) as Mixed<number> | undefined
  return (
    <div className="prop-section" data-testid="multi-audio">
      <div className="prop-section__title">Audio</div>
      <div className="prop-grid">
        <NumberField label="Volume" value={num(db)} mixed={db === MIXED} precision={1} step={0.5} min={MIN_DB} max={34} suffix="dB" onChange={(v, k) => setAnim(ids, 'Volume', 'audio.volume', v <= MIN_DB ? 0 : Math.min(MAX_CLIP_GAIN, dbToGain(v)), k)} />
        <NumberField label="Fade in" value={num(fadeIn) / 1e6} mixed={fadeIn === MIXED} precision={1} step={0.1} min={0} max={30} suffix="s" onChange={(v, k) => editAudio('Fade in', (a) => void (a.fadeIn = Math.round(v * 1e6)), k)} />
        <NumberField label="Fade out" value={num(fadeOut) / 1e6} mixed={fadeOut === MIXED} precision={1} step={0.1} min={0} max={30} suffix="s" onChange={(v, k) => editAudio('Fade out', (a) => void (a.fadeOut = Math.round(v * 1e6)), k)} />
      </div>
      <MultiCheck label="Mute" value={aud((a) => a.muted) as Mixed<boolean>} testId="multi-mute" onChange={(on) => editAudio(on ? 'Mute' : 'Unmute', (a) => void (a.muted = on))} />
      <MultiCheck label="Normalize loudness" value={aud((a) => a.normalizeLufs != null) as Mixed<boolean>} onChange={(on) => editAudio(on ? 'Normalize loudness' : 'Stop normalizing', (a) => void (a.normalizeLufs = on ? (a.normalizeLufs ?? DEFAULT_NORMALIZE_TARGET) : null))} />
      <MultiCheck label="Reduce noise" value={aud((a) => a.denoise.enabled) as Mixed<boolean>} onChange={(on) => editAudio(on ? 'Reduce noise' : 'Stop reducing noise', (a) => void (a.denoise.enabled = on))} />
      <MultiCheck label="Duck under voice-over" value={aud((a) => a.duckUnderVoice) as Mixed<boolean>} onChange={(on) => editAudio('Duck under voice-over', (a) => void (a.duckUnderVoice = on))} />
    </div>
  )
}

function TextStyleSection({ clips, ids }: { clips: Clip[]; ids: Id[] }) {
  const fonts = useFonts()
  const tx = <T,>(f: (t: TextProps) => T) => commonValue(clips, (c) => (c.type === 'text' ? f(c.text) : undefined)) as Mixed<T> | undefined
  const editText = (label: string, fn: (t: TextProps) => void, key?: string) => editAll(ids, label, (c) => c.type === 'text' && fn(c.text), (c) => c.type === 'text', key)
  const family = tx((t) => t.fontFamily)
  const fontOptions = [...new Set([...(typeof family === 'string' ? [family] : []), ...fonts])].map((f) => [f, f] as const)
  const size = tx((t) => t.fontSize)
  const H = 1080
  return (
    <div className="prop-section" data-testid="multi-text">
      <div className="prop-section__title">Text style</div>
      <MultiSelect label="Font" value={family} options={fontOptions} testId="multi-font" onChange={(f) => editText('Font', (t) => void (t.fontFamily = f))} />
      <div className="prop-grid">
        <NumberField label="Size" value={num(size, 0.07)} mixed={size === MIXED} displayScale={H} precision={0} min={0.002} max={2} onChange={(v, k) => editText('Font size', (t) => void (t.fontSize = v), k)} />
        <MultiSelect label="Weight" value={tx((t) => String(t.fontWeight))} options={WEIGHTS} onChange={(w) => editText('Font weight', (t) => void (t.fontWeight = Number(w)))} />
        <MultiColor label="Color" value={tx((t) => t.color)} onChange={(v) => editText('Text color', (t) => void (t.color = v), 'multi-text-color')} />
      </div>
      <MultiCheck label="Outline" value={tx((t) => t.stroke.enabled)} onChange={(on) => editText(on ? 'Add outline' : 'Remove outline', (t) => void (t.stroke.enabled = on))} />
      <MultiCheck label="Background box" value={tx((t) => t.background.enabled)} onChange={(on) => editText(on ? 'Add background' : 'Remove background', (t) => void (t.background.enabled = on))} />
      <MultiCheck label="Shadow" value={tx((t) => t.shadow.enabled)} onChange={(on) => editText(on ? 'Add shadow' : 'Remove shadow', (t) => void (t.shadow.enabled = on))} />
    </div>
  )
}

export function MultiClipProperties({ project, ids }: { project: Project; ids: Id[] }) {
  const playhead = useEditor((s) => s.playhead)
  const clips = useMemo(() => ids.map((id) => project.clips[id]).filter(Boolean), [project, ids])
  const groups = useMemo(() => new Set(sharedGroups(clips)), [clips])
  if (!clips.length) return null
  const kinds = [...new Set(clips.map((c) => c.type))].join(', ')
  return (
    <div data-testid="multi-clip-properties">
      <p className="library-note">
        Editing {clips.length} clips ({kinds}). Changes apply to all of them; “—” means they differ.
      </p>
      {groups.has('transform') && <TransformSection clips={clips} ids={ids} playhead={playhead} />}
      {groups.has('blend') && <BlendSection clips={clips} ids={ids} playhead={playhead} />}
      {groups.has('adjust') && <AdjustSection clips={clips} ids={ids} playhead={playhead} />}
      {groups.has('filter') && <FilterSection clips={clips} ids={ids} />}
      {groups.has('animation') && <AnimationSection clips={clips} ids={ids} />}
      {groups.has('speed') && <SpeedSection clips={clips} ids={ids} />}
      {groups.has('audio') && <AudioSection clips={clips} ids={ids} playhead={playhead} />}
      {groups.has('textStyle') && <TextStyleSection clips={clips} ids={ids} />}
      {!groups.size && <p className="library-note">These clips have no settings in common.</p>}
    </div>
  )
}
