/**
 * "Adjust" section: colour adjustments (exposure, brightness, contrast,
 * saturation, temperature, tint, highlights, shadows) and blur / sharpen /
 * vignette for a visual clip, each keyframable. Rendered by the shared pixel
 * pass (WebGL2 LayerProcessor or the CPU fallback), identical in export.
 */
import { RotateCcw } from 'lucide-react'
import { ADJUSTMENTS } from '@core/animation/properties'
import type { VisualClip } from '@core/model/types'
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
      {(clip.type === 'video' || clip.type === 'image' || clip.type === 'compound' || clip.type === 'adjustment') && <LutSlot clip={clip} />}
    </div>
  )
}
