/**
 * Smooth slow-mo (blend in-between frames when a clip plays slower than its
 * source) and motion blur (blur that follows the clip's own movement and
 * speed). Rendering: core/composition/temporal.ts.
 */
import { DEFAULT_SHUTTER } from '@core/composition/temporal'
import { instantSpeed } from '@core/speed/speedCurve'
import type { Project, VideoClip, VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'

function apply(label: string, fn: (p: Project) => void, mergeKey?: string): void {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

/** True when some part of the clip plays slower than 1×. */
function playsSlow(c: VideoClip): boolean {
  for (let i = 0; i <= 64; i++) if (instantSpeed(c, (c.duration * i) / 64) < 0.999) return true
  return false
}

export function SmoothMotionSection({ clip }: { clip: VisualClip }) {
  const video = clip.type === 'video' ? clip : null
  const mb = clip.visual.motionBlur
  const on = !!mb?.enabled
  const shutter = mb?.shutter ?? DEFAULT_SHUTTER
  const frozen = !!video?.freezeFrame
  return (
    <div className="prop-section" data-testid="smooth-motion-section">
      <div className="prop-section__title">Smooth motion</div>
      {video && !frozen && (
        <>
          <label className="prop-check" data-tooltip="Blends neighbouring frames so slowed footage glides instead of stuttering">
            <input
              type="checkbox"
              data-testid="smooth-slowmo"
              checked={video.slowMo === 'blend'}
              onChange={(e) =>
                apply(e.target.checked ? 'Smooth slow-mo on' : 'Smooth slow-mo off', (p) => {
                  ;(p.clips[clip.id] as VideoClip).slowMo = e.target.checked ? 'blend' : 'off'
                })
              }
            />
            Smooth slow-mo
          </label>
          {video.slowMo === 'blend' && !playsSlow(video) && (
            <p className="library-note">Takes effect where the clip plays slower than 1× (set Speed or a speed curve).</p>
          )}
        </>
      )}
      <label className="prop-check" data-tooltip="Blurs the clip along its own movement: keyframes, animations, shakes and fast speed ramps">
        <input
          type="checkbox"
          data-testid="motion-blur"
          checked={on}
          onChange={(e) =>
            apply(e.target.checked ? 'Motion blur on' : 'Motion blur off', (p) => {
              const v = (p.clips[clip.id] as VisualClip).visual
              v.motionBlur = { enabled: e.target.checked, shutter: v.motionBlur?.shutter ?? DEFAULT_SHUTTER }
            })
          }
        />
        Motion blur
      </label>
      {on && (
        <div className="prop-grid">
          <NumberField
            label="Amount"
            value={shutter}
            displayScale={100}
            suffix="%"
            min={0.05}
            max={1}
            step={0.05}
            onChange={(v, k) =>
              apply(
                'Motion blur amount',
                (p) => {
                  const vis = (p.clips[clip.id] as VisualClip).visual
                  vis.motionBlur = { enabled: true, shutter: Math.min(1, Math.max(0.05, v)) }
                },
                k
              )
            }
          />
        </div>
      )}
      {on && <p className="library-note">50% is a 180° film shutter. Blur shows where the clip moves (keyframes, animations, whip zooms) or plays faster than 1×.</p>}
    </div>
  )
}
