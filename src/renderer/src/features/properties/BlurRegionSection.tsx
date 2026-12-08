/**
 * Inspector for a blur region (core/timeline/blurRegion.ts): style (Blur /
 * Pixelate), strength, shape, feather, draw-on-preview, and cover the whole
 * video. The full Mask section below has the rest (any shape, invert,
 * keyframes); Follow motion makes the region follow a tracked object.
 */
import { PenSquare } from 'lucide-react'
import { coverWholeTimeline } from '@core/timeline/adjustment'
import { BLUR_REGION_STYLES, setBlurRegionStyle, strengthPath } from '@core/timeline/blurRegion'
import type { AdjustmentClip, BlurRegionStyle, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { AnimatedField } from '../keyframes/AnimatedField'
import { useBlurDraw } from '../mask/BlurRegionOverlay'

function run(label: string, fn: (p: Project) => void) {
  const r = editorStore.getState().apply(label, fn)
  if (!r.ok) toast(r.error, 'error')
}

export function BlurRegionSection({ clip, project }: { clip: AdjustmentClip; project: Project }) {
  const style = clip.blurRegion?.style ?? 'blur'
  const path = strengthPath(clip)
  const drawId = useBlurDraw((s) => s.clipId)
  const setDraw = useBlurDraw((s) => s.set)
  const drawing = drawId === clip.id
  const shape = clip.visual.mask.shape
  const hasTracked = Object.values(project.clips).some((c) => c.type === 'video' && !!c.tracking)
  return (
    <div className="prop-section" data-testid="blur-region-section">
      <div className="prop-section__title">Hide an area</div>
      <p className="library-note">Hides the area inside the box for this clip's whole length. Drag the box on the preview to move or resize it.</p>
      <div className="prop-row">
        <div className="blur-styles" role="radiogroup" aria-label="Blur style">
          {BLUR_REGION_STYLES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={style === s.id}
              className={style === s.id ? 'btn btn--small btn--primary' : 'btn btn--small'}
              data-testid={`blur-style-${s.id}`}
              onClick={() => style !== s.id && run(`Blur style: ${s.label}`, (p) => setBlurRegionStyle(p, clip.id, s.id as BlurRegionStyle))}
            >
              {s.label}
            </button>
          ))}
        </div>
        <select
          aria-label="Blur shape"
          data-testid="blur-shape"
          value={shape === 'ellipse' ? 'ellipse' : shape === 'rectangle' ? 'rectangle' : 'other'}
          onChange={(e) => {
            const v = e.target.value
            if (v === 'rectangle' || v === 'ellipse') run('Blur shape', (p) => void ((p.clips[clip.id] as AdjustmentClip).visual.mask.shape = v))
          }}
        >
          <option value="rectangle">Box</option>
          <option value="ellipse">Oval</option>
          {shape !== 'rectangle' && shape !== 'ellipse' && <option value="other">Custom (see Mask)</option>}
        </select>
      </div>
      <div className="prop-grid">
        {path && (
          <AnimatedField
            key={path}
            clip={clip}
            path={path}
            label={style === 'pixelate' ? 'Blocks' : 'Strength'}
            undoLabel="Blur strength"
            displayScale={1000}
            precision={0}
            min={style === 'pixelate' ? 0.002 : 0}
            max={style === 'pixelate' ? 0.1 : 0.06}
            step={0.001}
          />
        )}
        <AnimatedField clip={clip} path="visual.mask.feather" label="Feather" undoLabel="Blur feather" displayScale={100} suffix="%" min={0} max={1} />
      </div>
      <div className="prop-row">
        <button
          type="button"
          className={drawing ? 'btn btn--small btn--primary' : 'btn btn--small'}
          data-testid="blur-draw-toggle"
          aria-pressed={drawing}
          onClick={() => setDraw(drawing ? null : clip.id)}
        >
          <PenSquare size={13} /> {drawing ? 'Drag on the preview…' : 'Draw on preview'}
        </button>
        <button
          type="button"
          className="btn btn--small"
          data-testid="blur-cover-all"
          onClick={() => run('Cover whole video', (p) => coverWholeTimeline(p, clip.id))}
        >
          Cover whole video
        </button>
      </div>
      {!hasTracked && !clip.trackingLink && (
        <p className="library-note">Blurring something that moves? Track it on its video clip (Motion tracking), then pick it under Follow motion here.</p>
      )}
    </div>
  )
}
