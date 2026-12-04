import { FlipHorizontal2, FlipVertical2, Lock, Unlock } from 'lucide-react'
import { formatTimecode } from '@core/model/time'
import type { Clip, Id, Project, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { VisualStyleSections } from './VisualStyleSections'


function updateClip(id: Id, label: string, key: string, fn: (c: Clip) => void) {
  editorStore.getState().apply(label, (p) => {
    const c = p.clips[id]
    if (c) fn(c)
  }, { mergeKey: key })
}

function VisualSection({ clip }: { clip: VisualClip }) {
  const t = clip.visual.transform
  const set = (label: string, fn: (c: VisualClip) => void) => (_v: number, key: string) => updateClip(clip.id, label, key, (c) => fn(c as VisualClip))
  return (
    <>
      <div className="prop-section">
        <div className="prop-section__title">Transform</div>
        <div className="prop-grid">
          <NumberField label="X" value={t.x} displayScale={100} precision={1} suffix="%" step={0.5} onChange={(v, k) => set('Move', (c) => void (c.visual.transform.x = v))(v, k)} />
          <NumberField label="Y" value={t.y} displayScale={100} precision={1} suffix="%" step={0.5} onChange={(v, k) => set('Move', (c) => void (c.visual.transform.y = v))(v, k)} />
          <NumberField
            label="W"
            value={t.scaleX}
            displayScale={100}
            suffix="%"
            min={0.01}
            onChange={(v, k) =>
              set('Scale', (c) => {
                const tr = c.visual.transform
                if (tr.lockAspect) tr.scaleY = (tr.scaleY / tr.scaleX) * v
                tr.scaleX = v
              })(v, k)
            }
          />
          <NumberField
            label="H"
            value={t.scaleY}
            displayScale={100}
            suffix="%"
            min={0.01}
            onChange={(v, k) =>
              set('Scale', (c) => {
                const tr = c.visual.transform
                if (tr.lockAspect) tr.scaleX = (tr.scaleX / tr.scaleY) * v
                tr.scaleY = v
              })(v, k)
            }
          />
          <NumberField label="Rotate" value={t.rotation} suffix="°" onChange={(v, k) => set('Rotate', (c) => void (c.visual.transform.rotation = v))(v, k)} />
          <NumberField label="Opacity" value={clip.visual.opacity} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => set('Opacity', (c) => void (c.visual.opacity = v))(v, k)} />
        </div>
        <div className="prop-row">
          <IconButton
            icon={t.lockAspect ? <Lock size={14} /> : <Unlock size={14} />}
            label={t.lockAspect ? 'Aspect ratio locked' : 'Aspect ratio unlocked'}
            active={t.lockAspect}
            onClick={() => updateClip(clip.id, 'Toggle aspect lock', `lock-${Date.now()}`, (c) => void ((c as VisualClip).visual.transform.lockAspect = !t.lockAspect))}
          />
          <IconButton icon={<FlipHorizontal2 size={14} />} label="Flip horizontal" active={t.flipH} onClick={() => updateClip(clip.id, 'Flip', `flip-${Date.now()}`, (c) => void ((c as VisualClip).visual.transform.flipH = !t.flipH))} />
          <IconButton icon={<FlipVertical2 size={14} />} label="Flip vertical" active={t.flipV} onClick={() => updateClip(clip.id, 'Flip', `flip-${Date.now()}`, (c) => void ((c as VisualClip).visual.transform.flipV = !t.flipV))} />
          <select
            value={clip.visual.fit}
            aria-label="Fit mode"
            data-tooltip="Fit mode"
            onChange={(e) => updateClip(clip.id, 'Fit mode', `fit-${Date.now()}`, (c) => void ((c as VisualClip).visual.fit = e.target.value as VisualClip['visual']['fit']))}
          >
            <option value="fit">Fit</option>
            <option value="fill">Fill</option>
            <option value="stretch">Stretch</option>
            <option value="none">Original size</option>
          </select>
        </div>
      </div>
      {clip.type === 'text' && (
        <div className="prop-section">
          <div className="prop-section__title">Text</div>
          <textarea
            className="prop-textarea"
            value={clip.text.content}
            rows={3}
            onChange={(e) =>
              updateClip(clip.id, 'Edit text', `text-${clip.id}`, (c) => {
                if (c.type === 'text') {
                  c.text.content = e.target.value
                  c.name = e.target.value.slice(0, 40) || 'Text'
                }
              })
            }
          />
          <div className="prop-grid">
            <NumberField label="Size" value={clip.text.fontSize} displayScale={1000} precision={0} min={0.005} onChange={(v, k) => updateClip(clip.id, 'Font size', k, (c) => void (c.type === 'text' && (c.text.fontSize = v)))} />
            <label className="num-field">
              <span className="num-field__label">Color</span>
              <input type="color" value={clip.text.color} onChange={(e) => updateClip(clip.id, 'Text color', `color-${clip.id}`, (c) => void (c.type === 'text' && (c.text.color = e.target.value)))} />
            </label>
          </div>
        </div>
      )}
    </>
  )
}

function ClipProperties({ clip, project }: { clip: Clip; project: Project }) {
  const fps = project.settings.fps
  return (
    <>
      <div className="prop-section">
        <div className="prop-section__title">{clip.type[0].toUpperCase() + clip.type.slice(1)} clip</div>
        <div className="prop-kv">
          <span>Name</span>
          <span>{clip.name}</span>
          <span>Start</span>
          <span className="mono">{formatTimecode(clip.start, fps)}</span>
          <span>Duration</span>
          <span className="mono">{formatTimecode(clip.duration, fps)}</span>
          {'speed' in clip && (
            <>
              <span>Speed</span>
              <span>{clip.speed}×</span>
            </>
          )}
        </div>
        <label className="prop-check">
          <input type="checkbox" checked={clip.enabled} onChange={(e) => updateClip(clip.id, e.target.checked ? 'Enable clip' : 'Disable clip', `en-${Date.now()}`, (c) => void (c.enabled = e.target.checked))} />
          Enabled
        </label>
      </div>
      {clip.type !== 'audio' && <VisualSection clip={clip} />}
      {clip.type !== 'audio' && <VisualStyleSections clip={clip} />}
      {(clip.type === 'audio' || clip.type === 'video') && (
        <div className="prop-section">
          <div className="prop-section__title">Audio</div>
          <div className="prop-grid">
            <NumberField
              label="Volume"
              value={clip.audio.volume}
              displayScale={100}
              suffix="%"
              min={0}
              max={4}
              onChange={(v, k) => updateClip(clip.id, 'Volume', k, (c) => void ((c.type === 'audio' || c.type === 'video') && (c.audio.volume = v)))}
            />
          </div>
        </div>
      )}
    </>
  )
}

function ProjectProperties({ project }: { project: Project }) {
  const bg = project.settings.background
  return (
    <div className="prop-section">
      <div className="prop-section__title">Project</div>
      <div className="prop-kv">
        <span>Resolution</span>
        <span className="mono">
          {project.settings.width}×{project.settings.height}
        </span>
        <span>Frame rate</span>
        <span>
          <select
            value={project.settings.fps}
            aria-label="Frame rate"
            onChange={(e) => editorStore.getState().apply('Frame rate', (p) => void (p.settings.fps = Number(e.target.value)))}
          >
            {[24, 25, 29.97, 30, 50, 59.94, 60].map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </span>
        <span>Background</span>
        <span className="prop-inline">
          <select
            value={bg.type}
            aria-label="Canvas background type"
            onChange={(e) =>
              editorStore.getState().apply('Canvas background', (p) => void (p.settings.background = e.target.value === 'blur' ? { type: 'blur', amount: 0.5 } : { type: 'color', color: '#000000' }))
            }
          >
            <option value="color">Color</option>
            <option value="blur">Blurred video</option>
          </select>
          {bg.type === 'color' ? (
            <input
              type="color"
              value={bg.color}
              aria-label="Canvas background color"
              onChange={(e) => editorStore.getState().apply('Background color', (p) => void (p.settings.background = { type: 'color', color: e.target.value }), { mergeKey: 'bg-color' })}
            />
          ) : (
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={bg.amount}
              aria-label="Background blur amount"
              onChange={(e) => editorStore.getState().apply('Background blur', (p) => void (p.settings.background = { type: 'blur', amount: Number(e.target.value) }), { mergeKey: 'bg-blur' })}
            />
          )}
        </span>
        <span>Media</span>
        <span>{Object.keys(project.media).length} files</span>
        <span>Clips</span>
        <span>{Object.keys(project.clips).length}</span>
      </div>
      <p className="library-note">Select a clip on the timeline or canvas to edit its properties.</p>
    </div>
  )
}

export function PropertiesPanel() {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection.clipIds)
  const clip = selection.length === 1 ? project.clips[selection[0]] : undefined
  return (
    <section className="panel properties" aria-label="Properties">
      <div className="panel__header">
        <span className="panel__title">{clip ? 'Properties' : selection.length > 1 ? `${selection.length} clips selected` : 'Project'}</span>
      </div>
      <div className="properties__body">
        {clip ? <ClipProperties clip={clip} project={project} /> : selection.length > 1 ? <p className="library-note">Multi-clip editing arrives with the timeline phase.</p> : <ProjectProperties project={project} />}
      </div>
    </section>
  )
}
