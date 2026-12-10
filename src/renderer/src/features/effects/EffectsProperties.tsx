/**
 * Properties-panel sections for a visual clip's look: filter (+ intensity),
 * effect stack (enable, reorder, parameters, remove) and loop animation.
 */
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { effectDef } from '@core/effects/catalog'
import { filterPreset, isUserLut } from '@core/effects/filters'
import { LOOP_PRESETS } from '@core/effects/animations'
import { moveEffect, removeEffect, setEffectEnabled, setFilter, setLoopAnimation } from '@core/effects/operations'
import type { AnimationPreset, Project, VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast, useUi } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'
import { lutError } from './lutStore'
import { usePacks, userLutName } from './packs'
import { AnimatedField } from '../keyframes/AnimatedField'
import { ApplyToAllButton } from '../attributes/ApplyToAllButton'
import { PresetPicker } from '../properties/PresetPicker'
import { GroupResetButton } from '../properties/GroupResetButton'

let gesture = 0

function run(label: string, fn: (p: Project) => void, mergeKey?: string) {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

function Slider({ label, value, min, max, step, display, onChange }: { label: string; value: number; min: number; max: number; step: number; display?: (v: number) => string; onChange(v: number, key: string): void }) {
  return (
    <label className="fx-slider">
      <span title={label}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onPointerDown={() => ++gesture}
        onChange={(e) => onChange(Number(e.target.value), `fx-slider-${gesture}`)}
      />
      <span>{display ? display(value) : value.toFixed(step >= 1 ? 0 : step >= 0.1 ? 1 : 2)}</span>
    </label>
  )
}

function filterName(id: string): string {
  if (isUserLut(id)) return userLutName(id)
  return filterPreset(id)?.name ?? id
}

export function EffectsProperties({ clip }: { clip: VisualClip }) {
  const v = clip.visual
  const setTab = useUi((s) => s.setLibraryTab)
  const loop = v.animationLoop?.preset ?? 'none'
  usePacks('luts') // names of imported LUTs (stable ids, CO-011)
  return (
    <div className="prop-section" data-testid="effects-properties">
      <div className="prop-title-row">
        <span className="prop-section__title">Filter</span>
        <GroupResetButton clipId={clip.id} group="filter" />
        <ApplyToAllButton clipId={clip.id} group="filter" />
      </div>
      {v.filter ? (
        <div className="fx-prop">
          <div className="fx-prop__head">
            <span>{filterName(v.filter.presetId)}</span>
            <IconButton icon={<X size={13} />} label="Remove filter" onClick={() => run('Remove filter', (p) => setFilter(p, clip.id, null))} />
          </div>
          {/* Keyframable intensity (KF-005): the diamond animates visual.filter.intensity. */}
          <div data-testid="filter-intensity">
            <AnimatedField clip={clip} path="visual.filter.intensity" label="Intensity" undoLabel="Filter intensity" displayScale={100} precision={0} suffix="%" min={0} max={1} />
          </div>
          {isUserLut(v.filter.presetId) && lutError(v.filter.presetId) && <p className="fx-hint">LUT unavailable: {lutError(v.filter.presetId)}</p>}
        </div>
      ) : (
        <button type="button" className="btn btn--small" onClick={() => setTab('filters')}>
          Choose a filter…
        </button>
      )}

      <div className="prop-title-row">
        <span className="prop-section__title">Effects</span>
        <PresetPicker clipId={clip.id} kind="effects" />
        <GroupResetButton clipId={clip.id} group="effects" />
        <ApplyToAllButton clipId={clip.id} group="effects" />
      </div>
      {!v.effects.length && (
        <button type="button" className="btn btn--small" onClick={() => setTab('effects')}>
          Add an effect…
        </button>
      )}
      {v.effects.map((e, i) => {
        const def = effectDef(e.type)
        return (
          <div key={e.id} className={`fx-prop${e.enabled ? '' : ' is-off'}`} data-testid={`fx-prop-${e.type}`}>
            <div className="fx-prop__head">
              <input type="checkbox" checked={e.enabled} aria-label={`Enable ${def?.name ?? e.type}`} onChange={(ev) => run(ev.target.checked ? 'Enable effect' : 'Disable effect', (p) => setEffectEnabled(p, clip.id, e.id, ev.target.checked))} />
              <span>{def?.name ?? e.type}</span>
              <IconButton icon={<ChevronUp size={13} />} label="Move up" disabled={i === 0} onClick={() => run('Reorder effects', (p) => moveEffect(p, clip.id, e.id, -1))} />
              <IconButton icon={<ChevronDown size={13} />} label="Move down" disabled={i === v.effects.length - 1} onClick={() => run('Reorder effects', (p) => moveEffect(p, clip.id, e.id, 1))} />
              <IconButton icon={<X size={13} />} label="Remove effect" onClick={() => run(`Remove ${def?.name ?? 'effect'}`, (p) => removeEffect(p, clip.id, e.id))} />
            </div>
            {def?.params.map((pd) => {
              const step = pd.step ?? 0.01
              return (
                <AnimatedField
                  key={pd.key}
                  clip={clip}
                  path={`visual.effects.${e.id}.${pd.key}`}
                  label={pd.label}
                  undoLabel={`${def.name}: ${pd.label}`}
                  min={pd.min}
                  max={pd.max}
                  step={step}
                  precision={step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3}
                />
              )
            })}
          </div>
        )
      })}

      <div className="prop-section__title">Loop animation</div>
      <div className="prop-row">
        <select
          aria-label="Loop animation"
          value={loop}
          onChange={(ev) => run('Loop animation', (p) => setLoopAnimation(p, clip.id, ev.target.value as AnimationPreset, v.animationLoop?.duration ?? 1_000_000))}
        >
          {LOOP_PRESETS.map((l) => (
            <option key={l.preset} value={l.preset}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      {loop !== 'none' && loop !== 'ken-burns' && (
        <Slider
          label="Cycle (s)"
          value={(v.animationLoop?.duration ?? 1e6) / 1e6}
          min={0.2}
          max={8}
          step={0.1}
          onChange={(x, k) => run('Loop speed', (p) => setLoopAnimation(p, clip.id, loop, Math.round(x * 1e6)), k)}
        />
      )}
    </div>
  )
}
