/** Canvas background of one video/photo clip (letterbox areas): project default, none, colour or blur; Apply to all. */
import { applyCanvasBackgroundToAll, BACKGROUND_PATTERNS, CANVAS_BLUR_PRESETS, CANVAS_SWATCHES, defaultPattern, setClipCanvasBackground } from '@core/composition/canvasBackground'
import type { BackgroundPatternId, CanvasBackground, ClipCanvasBackground, ImageClip, Project, VideoClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { ColorInput } from '../../ui/ColorInput'

type Mode = 'project' | 'none' | 'color' | 'blur' | 'pattern' | 'image'

/** A photo background seeded with the first imported photo (null when there is none). */
export function firstPhotoBackground(project: Project): CanvasBackground | null {
  const m = Object.values(project.media).find((x) => x.kind === 'image' && !x.missing)
  return m ? { type: 'image', mediaId: m.id } : null
}

/**
 * Pattern (style + two colours) and photo pickers for a canvas background
 * (VE-024), shared by the clip section and the project properties.
 */
export function BackgroundStyleFields({ bg, project, onChange, mergeKey, testPrefix }: { bg: CanvasBackground; project: Project; onChange: (bg: CanvasBackground, label: string, mergeKey?: string) => void; mergeKey: string; testPrefix: string }) {
  if (bg.type === 'pattern') {
    return (
      <div className="canvas-bg__swatches">
        <select
          aria-label="Background pattern"
          data-testid={`${testPrefix}-pattern`}
          value={bg.pattern}
          onChange={(e) => onChange({ ...bg, pattern: e.target.value as BackgroundPatternId }, 'Background pattern')}
        >
          {BACKGROUND_PATTERNS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
        <ColorInput value={bg.color} aria-label="Pattern base colour" data-testid={`${testPrefix}-pattern-color`} onChange={(v: string) => onChange({ ...bg, color: v }, 'Pattern colour', `${mergeKey}-c1`)} />
        <ColorInput value={bg.color2} aria-label="Pattern second colour" data-testid={`${testPrefix}-pattern-color2`} onChange={(v: string) => onChange({ ...bg, color2: v }, 'Pattern colour', `${mergeKey}-c2`)} />
      </div>
    )
  }
  if (bg.type === 'image') {
    const photos = Object.values(project.media).filter((m) => m.kind === 'image')
    return (
      <div className="canvas-bg__swatches">
        <select aria-label="Background photo" data-testid={`${testPrefix}-photo`} value={bg.mediaId} onChange={(e) => onChange({ type: 'image', mediaId: e.target.value }, 'Background photo')}>
          {!project.media[bg.mediaId] && <option value={bg.mediaId}>(removed photo)</option>}
          {photos.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </div>
    )
  }
  return null
}

function run(label: string, fn: (p: Project) => void, mergeKey?: string): boolean {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

export function CanvasBackgroundSection({ clip, project }: { clip: VideoClip | ImageClip; project: Project }) {
  const own = clip.visual.canvasBackground ?? null
  const mode: Mode = own ? (own.type === 'transparent' ? 'none' : own.type) : 'project'
  // What the clip shows now (own override or the project's), used to seed a new choice.
  const shown: ClipCanvasBackground = own ?? project.settings.background
  const set = (bg: ClipCanvasBackground | null, label: string, key?: string) => run(label, (p) => void setClipCanvasBackground(p, [clip.id], bg), key)
  const color = shown.type === 'color' ? shown.color : '#000000'
  const amount = shown.type === 'blur' ? shown.amount : 0.35
  return (
    <div className="prop-section" data-testid="canvas-bg-section">
      <div className="prop-section__title">Canvas background</div>
      <div className="seg-toggle" role="tablist" aria-label="Canvas background">
        {(
          [
            ['project', 'Project'],
            ['none', 'None'],
            ['color', 'Color'],
            ['blur', 'Blur'],
            ['pattern', 'Pattern'],
            ['image', 'Photo']
          ] as [Mode, string][]
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? 'is-on' : ''}
            data-testid={`canvas-bg-${m}`}
            onClick={() => {
              if (m === mode) return
              if (m === 'project') set(null, 'Canvas background: project')
              else if (m === 'none') set({ type: 'none' }, 'Canvas background: none')
              else if (m === 'color') set({ type: 'color', color }, 'Canvas background colour')
              else if (m === 'pattern') set(shown.type === 'pattern' ? shown : defaultPattern(), 'Canvas background pattern')
              else if (m === 'image') {
                const photo = shown.type === 'image' ? shown : firstPhotoBackground(project)
                if (photo) set(photo, 'Canvas background photo')
                else toast('Import a photo first to use it as the background', 'error')
              } else set({ type: 'blur', amount }, 'Canvas background blur')
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'color' && (
        <div className="canvas-bg__swatches">
          {CANVAS_SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              className={`canvas-bg__swatch${color === c ? ' is-on' : ''}`}
              style={{ background: c }}
              aria-label={`Background ${c}`}
              onClick={() => set({ type: 'color', color: c }, 'Canvas background colour')}
            />
          ))}
          <ColorInput
            value={color}
            aria-label="Custom background colour"
            data-testid="canvas-bg-picker"
            onChange={(v: string) => set({ type: 'color', color: v }, 'Canvas background colour', `cbg-${clip.id}`)}
          />
        </div>
      )}
      {mode === 'blur' && (
        <>
          <div className="canvas-bg__swatches">
            {CANVAS_BLUR_PRESETS.map((a, i) => (
              <button
                key={a}
                type="button"
                className={`btn btn--small${Math.abs(amount - a) < 1e-6 ? ' is-on' : ''}`}
                data-testid={`canvas-bg-blur-${i + 1}`}
                onClick={() => set({ type: 'blur', amount: a }, 'Canvas background blur')}
              >
                {['Light', 'Medium', 'Strong', 'Max'][i]}
              </button>
            ))}
          </div>
          <div className="prop-inline">
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={amount}
              aria-label="Clip background blur amount"
              onChange={(e) => set({ type: 'blur', amount: Number(e.target.value) }, 'Canvas background blur', `cbg-${clip.id}`)}
            />
          </div>
        </>
      )}
      {(mode === 'pattern' || mode === 'image') && own && own.type !== 'none' && (
        <BackgroundStyleFields bg={own} project={project} mergeKey={`cbg-${clip.id}`} testPrefix="canvas-bg-style" onChange={(bg, label, key) => set(bg, label, key)} />
      )}
      <div className="prop-row">
        <span className="library-note">{mode === 'project' ? 'Uses the project background.' : 'Shown around this clip where the picture does not fill the canvas.'}</span>
        <button
          type="button"
          className="btn btn--small"
          data-testid="canvas-bg-apply-all"
          data-tooltip="Use this background for every clip (and the project default)"
          onClick={() => run('Canvas background: apply to all', (p) => applyCanvasBackgroundToAll(p, shown))}
        >
          Apply to all
        </button>
      </div>
    </div>
  )
}
