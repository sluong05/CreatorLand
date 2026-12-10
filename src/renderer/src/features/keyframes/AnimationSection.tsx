/**
 * "Animation" section for photos, videos and shapes:
 *  - In / Out / Loop presets (fade, slide, zoom, Ken Burns): procedural, stored
 *    on visual.animationIn/Out/Loop, follow the clip when it is trimmed.
 *  - Keyframe presets: write ordinary, editable keyframes (fade, slide, zoom,
 *    pan, Ken Burns variants) via core/animation/presets.ts.
 * Both are evaluated by the shared resolver, so preview and export match.
 */
import { useState } from 'react'
import { DEFAULT_PRESET_DURATION, KEYFRAME_PRESETS, applyKeyframePreset, type KeyframePresetId } from '@core/animation/presets'
import { US_PER_SECOND } from '@core/model/time'
import type { AnimationPreset, ClipAnimation, VisualClip } from '@core/model/types'
import { NumberField } from '../../ui/NumberField'
import { toast } from '../../state/ui'
import { applyKf } from './keyframeState'
import { ApplyToAllButton } from '../attributes/ApplyToAllButton'

const IN_OUT: { id: AnimationPreset; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'slide-left', label: 'Slide left' },
  { id: 'slide-right', label: 'Slide right' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'slide-down', label: 'Slide down' },
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'zoom-out', label: 'Zoom out' }
]

let seq = 0

function AnimRow({ clip, which, label }: { clip: VisualClip; which: 'animationIn' | 'animationOut'; label: string }) {
  const a = clip.visual[which]
  const set = (next: ClipAnimation | null, key = `anim-${++seq}`) =>
    applyKf(`${label} animation`, (p) => {
      const c = p.clips[clip.id]
      if (c && c.type !== 'audio') c.visual[which] = next
    }, key)
  const preset = a?.preset ?? 'none'
  return (
    <div className="kf-anim-row">
      <span className="num-field__label">{label}</span>
      <select
        value={preset}
        aria-label={`${label} animation`}
        onChange={(e) => {
          const id = e.target.value as AnimationPreset
          set(id === 'none' ? null : { preset: id, duration: a?.duration ?? Math.min(DEFAULT_PRESET_DURATION, Math.floor(clip.duration / 2)) })
        }}
      >
        {IN_OUT.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {a && preset !== 'none' && (
        <NumberField
          label="Length"
          value={a.duration / US_PER_SECOND}
          precision={1}
          step={0.1}
          min={0.1}
          max={clip.duration / US_PER_SECOND}
          suffix="s"
          onChange={(v, k) => set({ ...a, duration: Math.round(v * US_PER_SECOND) }, k)}
        />
      )}
    </div>
  )
}

export function AnimationSection({ clip }: { clip: VisualClip }) {
  const [seconds, setSeconds] = useState(DEFAULT_PRESET_DURATION / US_PER_SECOND)
  const loop = clip.visual.animationLoop?.preset === 'ken-burns'
  const categories = [...new Set(KEYFRAME_PRESETS.map((d) => d.category))]
  const apply = (id: KeyframePresetId, label: string) => {
    const r = applyKf(label, (p) => applyKeyframePreset(p, clip.id, id, { duration: Math.round(seconds * US_PER_SECOND) }))
    if (r) toast(`${label}: keyframes added — edit them below or on the timeline`)
  }
  return (
    <div className="prop-section" data-testid="animation-section">
      <div className="prop-title-row">
        <span className="prop-section__title">Animation</span>
        <ApplyToAllButton clipId={clip.id} group="animation" />
      </div>
      <AnimRow clip={clip} which="animationIn" label="In" />
      <AnimRow clip={clip} which="animationOut" label="Out" />
      <label className="prop-check">
        <input
          type="checkbox"
          checked={loop}
          aria-label="Ken Burns (whole clip)"
          onChange={(e) =>
            applyKf('Ken Burns', (p) => {
              const c = p.clips[clip.id]
              if (c && c.type !== 'audio') c.visual.animationLoop = e.target.checked ? { preset: 'ken-burns', duration: 0 } : null
            })
          }
        />
        Ken Burns (slow zoom over the whole clip)
      </label>
      <div className="kf-presets">
        <div className="kf-presets__head">
          <span className="library-note">Keyframe presets (editable after applying)</span>
          <NumberField label="In/Out" value={seconds} precision={1} step={0.1} min={0.1} max={30} suffix="s" onChange={(v) => setSeconds(v)} />
        </div>
        <select
          aria-label="Apply keyframe preset"
          value=""
          onChange={(e) => {
            const d = KEYFRAME_PRESETS.find((x) => x.id === e.target.value)
            if (d) apply(d.id, d.label)
          }}
        >
          <option value="">Apply a keyframe preset…</option>
          {categories.map((cat) => (
            <optgroup key={cat} label={cat}>
              {KEYFRAME_PRESETS.filter((d) => d.category === cat).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </div>
  )
}
