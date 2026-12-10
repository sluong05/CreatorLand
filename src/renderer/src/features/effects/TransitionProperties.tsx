/**
 * Properties of the transition selected on the timeline: style, duration
 * (clamped by the two clips), Apply to all cuts on the track, Remove.
 * Options (TR-016: dip colour, strength) and an easing curve (TR-017).
 */
import { formatTimecode } from '@core/model/time'
import type { Project, Transition, TransitionEasing, TransitionParams, TransitionType } from '@core/model/types'
import { TRANSITION_EASINGS, transitionParamSpec } from '@core/effects/transitionParams'
import { ColorInput } from '../../ui/ColorInput'
import { TRANSITIONS, TRANSITION_CATEGORIES } from '@core/effects/transitions'
import { isAudioCrossfade } from '@core/audio/crossfade'
import { MIN_TRANSITION, maxTransitionDuration, updateTransition } from '@core/timeline/transitions'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { applyToAllCuts, removeTransitionById } from '../timeline/transitionActions'

function update(tr: Transition, label: string, patch: { type?: TransitionType; duration?: number; params?: TransitionParams | null; easing?: TransitionEasing | null }, key?: string) {
  const r = editorStore.getState().apply(label, (p) => void updateTransition(p, tr.id, patch), key ? { mergeKey: key } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

export function TransitionProperties({ tr, project }: { tr: Transition; project: Project }) {
  const fps = project.settings.fps
  const from = project.clips[tr.fromClipId]
  const to = project.clips[tr.toClipId]
  const max = maxTransitionDuration(project, tr.fromClipId, tr.toClipId)
  const min = Math.min(MIN_TRANSITION, max)
  // Audio tracks: the transition is an equal-power audio crossfade (AU-006); it has no picture style.
  const audio = isAudioCrossfade(project, tr.id)
  return (
    <div className="prop-section" data-testid="transition-properties">
      <div className="prop-section__title">{audio ? 'Audio crossfade' : 'Transition'}</div>
      <div className="prop-kv">
        <span>Between</span>
        <span title={`${from?.name ?? '?'} → ${to?.name ?? '?'}`}>
          {from?.name ?? '?'} → {to?.name ?? '?'}
        </span>
        <span>Cut at</span>
        <span className="mono">{to ? formatTimecode(to.start, fps) : '–'}</span>
        {!audio && <span>Style</span>}
        {!audio && (
        <span>
          <select
            value={tr.type}
            aria-label="Transition style"
            data-testid="transition-style"
            onChange={(e) => update(tr, 'Transition style', { type: e.target.value as TransitionType })}
          >
            {TRANSITION_CATEGORIES.map((c) => (
              <optgroup key={c.id} label={c.label}>
                {TRANSITIONS.filter((t) => t.category === c.id).map((t) => (
                  <option key={t.type} value={t.type}>
                    {t.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </span>
        )}
      </div>
      <div className="prop-grid" data-testid="transition-duration">
        <NumberField label="Duration" value={tr.duration / 1e6} min={min / 1e6} max={max / 1e6} step={0.05} precision={2} suffix="s" onChange={(v, key) => update(tr, 'Transition duration', { duration: Math.round(v * 1e6) }, key)} />
      </div>
      <TransitionOptions tr={tr} />
      <p className="library-note">Up to {(max / 1e6).toFixed(2)} s: half of it plays over each clip, so it can't be longer than the shorter clip. Drag the badge's edges on the timeline to change it too.</p>
      <div className="prop-row">
        {!audio && <button type="button" className="btn btn--small" data-testid="transition-apply-all" onClick={() => applyToAllCuts(tr.trackId, tr.type, tr.duration, tr)}>
          Apply to all cuts
        </button>}
        <button type="button" className="btn btn--small" data-testid="transition-remove" onClick={() => removeTransitionById(tr.id)}>
          Remove
        </button>
      </div>
    </div>
  )
}

/** TR-016 / TR-017: the style's options and the easing curve. */
function TransitionOptions({ tr }: { tr: Transition }) {
  const spec = transitionParamSpec(tr.type)
  return (
    <div className="prop-grid" data-testid="transition-options">
      <label className="num-field">
        <span className="num-field__label">Easing</span>
        <select value={tr.easing ?? 'linear'} aria-label="Transition easing" data-testid="transition-easing" onChange={(e) => update(tr, 'Transition easing', { easing: e.target.value as TransitionEasing })}>
          {TRANSITION_EASINGS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      {spec.color && (
        <label className="num-field">
          <span className="num-field__label">Color</span>
          <ColorInput value={tr.params?.color ?? spec.color} onChange={(v: string) => update(tr, 'Transition color', { params: { color: v } }, `tr-color-${tr.id}`)} aria-label="Transition color" data-testid="transition-color" />
        </label>
      )}
      {spec.strength && <NumberField label="Strength" value={tr.params?.strength ?? 1} displayScale={100} suffix="%" min={0} max={2} onChange={(v, key) => update(tr, 'Transition strength', { params: { strength: v } }, key)} />}
      {tr.params && (
        <button type="button" className="btn btn--small" data-testid="transition-options-reset" onClick={() => update(tr, 'Reset transition options', { params: null })}>
          Reset options
        </button>
      )}
    </div>
  )
}
