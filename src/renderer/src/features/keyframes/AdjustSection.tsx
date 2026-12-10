/**
 * "Adjust" section: colour adjustments (exposure, brightness, contrast,
 * saturation, temperature, tint, highlights, shadows) and blur / sharpen /
 * vignette for a visual clip, each keyframable. Rendered by the shared pixel
 * pass (WebGL2 LayerProcessor or the CPU fallback), identical in export.
 */
import { RotateCcw } from 'lucide-react'
import { ADJUSTMENTS } from '@core/animation/properties'
import { Pipette } from 'lucide-react'
import type { Project, VisualClip } from '@core/model/types'
import { setAdjustMix, setLookOrder } from '@core/effects/operations'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { useKeyPicker } from '../preview/KeyPicker'
import { IconButton } from '../../ui/IconButton'
import { AnimatedField } from './AnimatedField'
import { applyKf } from './keyframeState'
import { ApplyToAllButton } from '../attributes/ApplyToAllButton'
import { AutoAdjustRow } from '../color/ColorTools'
import { LutSlot } from '../color/LutSlot'

export function AdjustSection({ clip }: { clip: VisualClip }) {
  const changed = ADJUSTMENTS.some((a) => (clip.visual.adjustments[a.key as keyof VisualClip['visual']['adjustments']] ?? 0) !== 0 || clip.keyframes[`visual.adjustments.${a.key}`])
  return (
    <div className="prop-section" data-testid="adjust-section">
      <div className="prop-row">
        <span className="prop-section__title">Adjust</span>
        <span style={{ marginLeft: 'auto' }}>
          <ApplyToAllButton clipId={clip.id} group="adjust" />
          <IconButton
            icon={<RotateCcw size={13} />}
            label="Reset adjustments"
            disabled={!changed}
            onClick={() =>
              applyKf('Reset adjustments', (p) => {
                const c = p.clips[clip.id]
                if (!c || c.type === 'audio') return
                for (const a of ADJUSTMENTS) {
                  delete c.keyframes[`visual.adjustments.${a.key}`]
                  ;(c.visual.adjustments as unknown as Record<string, number>)[a.key] = 0
                }
              })
            }
          />
        </span>
      </div>
      <AutoAdjustRow clip={clip} />
      {(clip.type === 'video' || clip.type === 'image') && <WhiteBalancePick clipId={clip.id} />}
      <div className="kf-list">
        {ADJUSTMENTS.map((a) => (
          <AnimatedField
            key={a.key}
            clip={clip}
            path={`visual.adjustments.${a.key}`}
            label={a.label}
            displayScale={100}
            min={a.min}
            max={a.max}
            suffix=""
          />
        ))}
      </div>
      <label className="prop-check" data-tooltip="Keep skin tones natural when raising saturation, vibrance or HSL">
        <input
          type="checkbox"
          data-testid="skin-protect"
          checked={(clip.visual.adjustments.skinProtect ?? 0) > 0}
          onChange={(e) =>
            applyKf('Skin tone protection', (p) => {
              const c = p.clips[clip.id]
              if (!c || c.type === 'audio') return
              c.visual.adjustments.skinProtect = e.target.checked ? 1 : 0
            })
          }
        />
        Protect skin tones
      </label>
      {(clip.type === 'video' || clip.type === 'image' || clip.type === 'compound' || clip.type === 'adjustment') && <LutSlot clip={clip} />}
      {(clip.type === 'video' || clip.type === 'image' || clip.type === 'adjustment') && <LookStackRow clip={clip} />}
    </div>
  )
}

/** Arms the preview eyedropper in white-balance mode (CO-023). */
function WhiteBalancePick({ clipId }: { clipId: string }) {
  const armed = useKeyPicker((s) => s.clipId === clipId && s.mode === 'wb')
  const set = useKeyPicker((s) => s.set)
  return (
    <div className="prop-row">
      <button
        type="button"
        className={`btn btn--small${armed ? ' is-on' : ''}`}
        data-testid="wb-pick"
        aria-pressed={armed}
        data-tooltip="White balance: click this, then click something white or grey in the player to set Temperature and Tint (Esc cancels)"
        onClick={() => set(armed ? null : clipId, 'wb')}
      >
        <Pipette size={13} /> {armed ? 'Click a grey point…' : 'White balance picker'}
      </button>
    </div>
  )
}

/** Adjust intensity and the order of the colour stages (CO-025). */
function LookStackRow({ clip }: { clip: VisualClip }) {
  const order = clip.visual.lookOrder === 'filter-first' ? 'filter-first' : 'adjust-first'
  const mix = typeof clip.visual.adjustMix === 'number' ? clip.visual.adjustMix : 1
  const run = (label: string, fn: (p: Project) => void, mergeKey?: string) => {
    const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
    if (!r.ok) toast(r.error, 'error')
  }
  return (
    <div className="lut-slot" data-testid="look-stack">
      <div className="lut-slot__intensity" data-testid="adjust-mix">
        <NumberField label="Adjust intensity" value={mix} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => run('Adjust intensity', (p) => setAdjustMix(p, [clip.id], v), k)} />
      </div>
      <div className="lut-slot__row">
        <span className="lut-slot__label">Order</span>
        <select
          value={order}
          aria-label="Order of Adjust and Filter"
          data-testid="look-order"
          onChange={(e) => run('Colour order', (p) => setLookOrder(p, [clip.id], e.target.value === 'filter-first' ? 'filter-first' : 'adjust-first'))}
        >
          <option value="adjust-first">Adjust, then LUT and filter</option>
          <option value="filter-first">LUT and filter, then Adjust</option>
        </select>
      </div>
    </div>
  )
}
