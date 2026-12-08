/**
 * "Keyframes" section of the properties panel: every animated property of the
 * selected clip with its keys. Each key can be jumped to, re-valued, given an
 * interpolation (linear / ease in / ease out / ease in-out / hold), moved to the
 * playhead, or deleted. Keys selected on the timeline are highlighted.
 */
import { Fragment, useState } from 'react'
import { Spline, Trash2, X } from 'lucide-react'
import { describeProperty } from '@core/animation/properties'
import { formatTimecode } from '@core/model/time'
import { EASINGS, clearKeyframes, moveKeyframes, removeKeyframes, setKeyframeEasing, updateKeyframe, type KeyframeRef } from '@core/timeline/keyframeOps'
import type { Clip, Easing } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { CurveEditor } from './CurveEditor'
import { KeyframeButton } from './KeyframeButton'
import { applyKf, clipLocal, useKeyframeSelection } from './keyframeState'

const NONE: KeyframeRef[] = []

export function KeyframeSection({ clip }: { clip: Clip }) {
  const fps = useEditor((s) => s.project.settings.fps)
  const playhead = useEditor((s) => s.playhead)
  const selected = useKeyframeSelection((s) => (s.clipId === clip.id ? s.refs : NONE))
  const paths = Object.keys(clip.keyframes).filter((p) => clip.keyframes[p].length > 0)
  const tracking = (clip as { trackingLink?: unknown }).trackingLink != null
  const { local, inside } = clipLocal(clip, playhead)
  const [curveKey, setCurveKey] = useState<string | null>(null)
  return (
    <div className="prop-section" data-testid="keyframe-section">
      <div className="prop-section__title">Keyframes</div>
      {tracking && <p className="library-note">Following a motion track: position keys are regenerated from the tracked clip. Detach the track before editing them by hand.</p>}
      {paths.length === 0 ? (
        <p className="library-note">Click a ◇ next to a property to animate it. Keys are added at the playhead; changing an animated value adds or updates a key there.</p>
      ) : (
        paths.map((path) => {
          const def = describeProperty(path, clip)
          const fmt = (v: number) => `${(v * def.displayScale).toFixed(def.precision)}${def.suffix}`
          return (
            <div className="kf-prop" key={path} data-kf-path={path}>
              <div className="kf-prop__head">
                <span className="kf-prop__name">{def.label}</span>
                <KeyframeButton clip={clip} paths={[path]} label={def.label} />
                <IconButton icon={<X size={12} />} label={`Remove all ${def.label} keyframes`} onClick={() => applyKf('Clear keyframes', (p) => clearKeyframes(p, clip.id, [path], local))} />
              </div>
              {clip.keyframes[path].map((k, i) => {
                const isSel = selected.some((r) => r.id === k.id)
                const last = i === clip.keyframes[path].length - 1
                const next = clip.keyframes[path][i + 1]
                const curveOpen = curveKey === k.id && !!next
                return (
                  <Fragment key={k.id}>
                    <div className={`kf-key${isSel ? ' is-selected' : ''}`} data-kf-id={k.id}>
                      <button type="button" className="kf-key__time mono" data-tooltip="Go to keyframe" onClick={() => editorStore.getState().setPlayhead(clip.start + k.time)}>
                        {formatTimecode(k.time, fps)}
                      </button>
                      <NumberField
                        label="="
                        value={k.value}
                        displayScale={def.displayScale}
                        precision={def.precision}
                        min={def.min}
                        max={def.max}
                        suffix={def.suffix}
                        onChange={(v, g) => applyKf('Edit keyframe', (p) => updateKeyframe(p, clip.id, { path, id: k.id }, { value: v }), g)}
                      />
                      <select
                        value={k.easing}
                        aria-label="Interpolation to next keyframe"
                        data-tooltip={last ? 'Interpolation (used when a later key is added)' : 'Interpolation to the next keyframe'}
                        onChange={(e) => applyKf('Keyframe interpolation', (p) => setKeyframeEasing(p, clip.id, [{ path, id: k.id }], e.target.value as Easing))}
                      >
                        {EASINGS.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.label}
                          </option>
                        ))}
                      </select>
                      <IconButton
                        icon={<Spline size={12} />}
                        label={last ? 'Curve editor (add a later keyframe first)' : 'Edit the curve to the next keyframe'}
                        disabled={last}
                        active={curveOpen}
                        className="kf-key__curve-btn"
                        onClick={() => setCurveKey(curveOpen ? null : k.id)}
                      />
                      <IconButton icon={<Trash2 size={12} />} label="Delete keyframe" onClick={() => applyKf('Delete keyframe', (p) => removeKeyframes(p, clip.id, [{ path, id: k.id }]))} />
                    </div>
                    {curveOpen && <CurveEditor clip={clip} path={path} keyframe={k} next={next} format={fmt} />}
                  </Fragment>
                )
              })}
            </div>
          )
        })
      )}
      {selected.length > 0 && (
        <div className="prop-row">
          <span className="library-note">{selected.length} selected on timeline</span>
          <select
            aria-label="Interpolation of selected keyframes"
            value=""
            onChange={(e) => e.target.value && applyKf('Keyframe interpolation', (p) => setKeyframeEasing(p, clip.id, selected, e.target.value as Easing))}
          >
            <option value="">Set interpolation…</option>
            {EASINGS.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn--small"
            disabled={!inside}
            data-tooltip="Move the selected keyframes so the earliest sits at the playhead"
            onClick={() => {
              const first = Math.min(...selected.map((r) => clip.keyframes[r.path]?.find((k) => k.id === r.id)?.time ?? Infinity))
              if (Number.isFinite(first)) applyKf('Move keyframes', (p) => moveKeyframes(p, clip.id, selected, local - first))
            }}
          >
            Move to playhead
          </button>
        </div>
      )}
    </div>
  )
}
