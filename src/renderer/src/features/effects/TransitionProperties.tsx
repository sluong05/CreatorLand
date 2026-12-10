/**
 * Properties of the transition selected on the timeline: style, duration
 * (clamped by the two clips), Apply to all cuts on the track, Remove.
 * Transitions have no easing setting: each style has its own built-in curve.
 */
import { formatTimecode } from '@core/model/time'
import type { Project, Transition, TransitionType } from '@core/model/types'
import { TRANSITIONS, TRANSITION_CATEGORIES } from '@core/effects/transitions'
import { isAudioCrossfade } from '@core/audio/crossfade'
import { MIN_TRANSITION, maxTransitionDuration, updateTransition } from '@core/timeline/transitions'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { applyToAllCuts, removeTransitionById } from '../timeline/transitionActions'

function update(tr: Transition, label: string, patch: { type?: TransitionType; duration?: number }, key?: string) {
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
      <p className="library-note">Up to {(max / 1e6).toFixed(2)} s: half of it plays over each clip, so it can't be longer than the shorter clip. Drag the badge's edges on the timeline to change it too.</p>
      <div className="prop-row">
        {!audio && <button type="button" className="btn btn--small" data-testid="transition-apply-all" onClick={() => applyToAllCuts(tr.trackId, tr.type, tr.duration)}>
          Apply to all cuts
        </button>}
        <button type="button" className="btn btn--small" data-testid="transition-remove" onClick={() => removeTransitionById(tr.id)}>
          Remove
        </button>
      </div>
    </div>
  )
}
