import { FlipHorizontal2, FlipVertical2, Lock, Unlock } from 'lucide-react'
import { CompoundSection } from '../compound/CompoundSection'
import { CanvasSizeFields } from './CanvasSizeFields'
import { BackgroundStyleFields, CanvasBackgroundSection, firstPhotoBackground } from './CanvasBackgroundSection'
import { LivePhotoSection, PhotoFrameSection } from './PhotoSections'
import { defaultPattern, setProjectBackground } from '@core/composition/canvasBackground'
import { TimecodeField } from '../../ui/TimecodeField'
import { moveClip } from '@core/timeline/operations'
import { setClipDuration } from '@core/timeline/retime'
import { magnetOn } from '@core/timeline/magnet'
import { mainTrack } from '@core/timeline/rippleInsert'
import { formatTimecode } from '@core/model/time'
import { ResetAllButton } from './ResetAllButton'
import { footageFps, FPS_PRESETS } from '@shared/export'
import type { Clip, Id, Project, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { TextProperties } from '../text/TextProperties'
import { VisualStyleSections } from './VisualStyleSections'
import { AudioProperties } from '../audio/AudioProperties'
import { getAnimatable, setAnimatable } from '@core/composition/canvasEdit'
import { AnimatedField } from '../keyframes/AnimatedField'
import { AdjustSection } from '../keyframes/AdjustSection'
import { ColorSection } from '../color/ColorSection'
import { AnimationSection } from '../keyframes/AnimationSection'
import { KeyframeSection } from '../keyframes/KeyframeSection'
import { MotionSections, MultiSelectionTools } from '../motion/MotionSections'
import { EffectsProperties } from '../effects/EffectsProperties'
import { coverWholeTimeline, setAdjustmentApplyTo } from '@core/timeline/adjustment'
import { toast } from '../../state/ui'
import { useState } from 'react'
import { renameClip } from '../timeline/ClipView'
import { isBlurRegion } from '@core/timeline/blurRegion'
import { BlurRegionSection } from './BlurRegionSection'
import { runCommand } from '../../app/commands'
import { MultiClipProperties } from '../attributes/MultiClipProperties'
import { TransitionProperties } from '../effects/TransitionProperties'
import { ColorInput } from '../../ui/ColorInput'
import { GroupResetButton } from './GroupResetButton'
import { PropSection, PropTabBar, PropTabProvider, propKindOf, usePropTab } from './propTabs'


/** One undo step; errors become a toast. */
function applyOrToast(label: string, fn: (p: Project) => void): boolean {
  const r = editorStore.getState().apply(label, fn)
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

function updateClip(id: Id, label: string, key: string, fn: (c: Clip) => void) {
  editorStore.getState().apply(label, (p) => {
    const c = p.clips[id]
    if (c) fn(c)
  }, { mergeKey: key })
}

const POSITION = ['visual.transform.x', 'visual.transform.y']
const SCALE = ['visual.transform.scaleX', 'visual.transform.scaleY']

/** Set W or H at the playhead (keyframed if animated), keeping the aspect when locked. */
function setScale(id: Id, axis: 'scaleX' | 'scaleY', v: number, key: string) {
  const playhead = editorStore.getState().playhead
  updateClip(id, 'Scale', key, (c) => {
    if (c.type === 'audio') return
    const local = Math.max(0, Math.min(c.duration - 1, playhead - c.start))
    const other = axis === 'scaleX' ? 'scaleY' : 'scaleX'
    const cur = getAnimatable(c, `visual.transform.${axis}`, local)
    if (c.visual.transform.lockAspect && cur > 0) setAnimatable(c, `visual.transform.${other}`, (getAnimatable(c, `visual.transform.${other}`, local) / cur) * v, local)
    setAnimatable(c, `visual.transform.${axis}`, v, local)
  })
}

function VisualSection({ clip }: { clip: VisualClip }) {
  const project = useEditor((s) => s.project)
  const t = clip.visual.transform
  return (
    <>
      <PropSection id="transform">
      <div className="prop-section">
        <div className="prop-title-row">
          <span className="prop-section__title">Transform</span>
          <GroupResetButton clipId={clip.id} group="transform" />
        </div>
        <div className="prop-grid">
          <AnimatedField clip={clip} path="visual.transform.x" label="X" undoLabel="Move" displayScale={100} precision={1} suffix="%" step={0.5} diamond={false} keyPaths={POSITION} keyLabel="Position" />
          <AnimatedField clip={clip} path="visual.transform.y" label="Y" undoLabel="Move" displayScale={100} precision={1} suffix="%" step={0.5} keyPaths={POSITION} keyLabel="Position" />
          <AnimatedField clip={clip} path="visual.transform.scaleX" label="W" displayScale={100} suffix="%" min={0.01} diamond={false} keyPaths={SCALE} keyLabel="Scale" onChange={(v, k) => setScale(clip.id, 'scaleX', v, k)} />
          <AnimatedField clip={clip} path="visual.transform.scaleY" label="H" displayScale={100} suffix="%" min={0.01} keyPaths={SCALE} keyLabel="Scale" onChange={(v, k) => setScale(clip.id, 'scaleY', v, k)} />
          <AnimatedField clip={clip} path="visual.transform.rotation" label="Rotate" suffix="°" />
          <AnimatedField clip={clip} path="visual.opacity" label="Opacity" displayScale={100} suffix="%" min={0} max={1} />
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
      </PropSection>
      <TextProperties clip={clip} project={project} />
    </>
  )
}

/** Adjustment layer: opacity (mix) and a one-click span over the whole video. */
function AdjustmentLayerSection({ clip }: { clip: VisualClip }) {
  const applyTo = clip.type === 'adjustment' && clip.applyTo === 'main' ? 'main' : 'below'
  return (
    <div className="prop-section" data-testid="adjustment-layer-section">
      <div className="prop-section__title">{applyTo === 'main' ? 'Applies to the main track' : 'Applies to layers below'}</div>
      <div className="prop-row">
        <label htmlFor="adjustment-apply-to">Apply to</label>
        <select
          id="adjustment-apply-to"
          data-testid="adjustment-apply-to"
          value={applyTo}
          onChange={(e) => {
            const v = e.target.value === 'main' ? 'main' : 'below'
            const r = editorStore.getState().apply(v === 'main' ? 'Apply to main track' : 'Apply to all layers below', (p) => setAdjustmentApplyTo(p, [clip.id], v))
            if (!r.ok) toast(r.error, 'error')
          }}
        >
          <option value="below">All layers below</option>
          <option value="main">Main track only</option>
        </select>
      </div>
      <p className="library-note">
        {applyTo === 'main'
          ? 'Filters, effects, Adjust and Mask settings here apply to the main track only; overlays, stickers and titles stay untouched.'
          : 'Filters, effects, Adjust and Mask settings here apply to every layer below this track. Drag the track higher to include titles.'}
      </p>
      <div className="prop-grid">
        <AnimatedField clip={clip} path="visual.opacity" label="Opacity" displayScale={100} suffix="%" min={0} max={1} />
      </div>
      <div className="prop-row">
        <button
          type="button"
          className="btn btn--small"
          data-testid="adjustment-cover-all"
          onClick={() => {
            const r = editorStore.getState().apply('Cover whole video', (p) => coverWholeTimeline(p, clip.id))
            if (!r.ok) toast(r.error, 'error')
          }}
        >
          Cover whole video
        </button>
      </div>
    </div>
  )
}

/** The clip's name: double-click (or Enter when focused) to rename. */
function ClipNameField({ clip }: { clip: Clip }) {
  const [editing, setEditing] = useState(false)
  if (!editing)
    return (
      <span
        className="prop-name"
        data-testid="prop-clip-name"
        tabIndex={0}
        title="Double-click to rename"
        onDoubleClick={() => setEditing(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') setEditing(true)
        }}
      >
        {clip.name}
      </span>
    )
  return (
    <input
      className="prop-name__input"
      data-testid="prop-clip-name-input"
      autoFocus
      defaultValue={clip.name}
      aria-label="Clip name"
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        renameClip(clip.id, e.currentTarget.value)
        setEditing(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = clip.name
          e.currentTarget.blur()
        }
      }}
    />
  )
}

/**
 * Duration field (VE-041): the clip gets exactly the typed length; in ripple
 * mode (or on the main track with the magnet on) later clips follow its end.
 */
function commitClipDuration(id: Id, d: number): boolean {
  if (!(d > 0)) {
    toast('The duration must be longer than 0', 'error')
    return false
  }
  const st = editorStore.getState()
  const c = st.project.clips[id]
  if (!c) return false
  const ripple = st.rippleMode || (magnetOn(st.project) && mainTrack(st.project)?.id === c.trackId)
  const r = st.apply('Change duration', (p) => setClipDuration(p, id, d, { ripple }))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  if (r.value < d) toast(`The clip can be ${formatTimecode(r.value, st.project.settings.fps)} at most here (${ripple ? 'end of its media' : 'next clip or end of its media'})`)
  return true
}

function ClipProperties({ clip, project }: { clip: Clip; project: Project }) {
  const fps = project.settings.fps
  const region = isBlurRegion(clip) as boolean
  const kind = propKindOf(clip)
  const tab = usePropTab(kind)
  return (
    <>
      <div className="prop-section">
        <div className="prop-title-row">
          <span className="prop-section__title">{region ? 'Blur region' : clip.type === 'adjustment' ? 'Adjustment layer' : `${clip.type[0].toUpperCase() + clip.type.slice(1)} clip`}</span>
          <ResetAllButton clip={clip} />
        </div>
        <div className="prop-kv">
          <span>Name</span>
          <ClipNameField key={clip.id} clip={clip} />
          <span>Start</span>
          <TimecodeField value={clip.start} fps={fps} label="Clip start" testId="prop-clip-start" onCommit={(t) => applyOrToast('Move clip', (p) => moveClip(p, clip.id, t))} />
          <span>Duration</span>
          <TimecodeField
            value={clip.duration}
            fps={fps}
            label="Clip duration"
            testId="prop-clip-duration"
            onCommit={(d) => commitClipDuration(clip.id, d)}
          />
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
      <PropTabBar kind={kind} tab={tab} />
      <PropTabProvider value={{ kind, tab }}>
      <PropSection id="blurRegion">{region && clip.type === 'adjustment' && <BlurRegionSection clip={clip} project={project} />}</PropSection>
      <PropSection id="adjLayer">{clip.type === 'adjustment' && !region && <AdjustmentLayerSection clip={clip} />}</PropSection>
      {clip.type === 'compound' && <CompoundSection clip={clip} project={project} />}
      {clip.type !== 'audio' && clip.type !== 'adjustment' && <VisualSection clip={clip} />}
      {clip.type !== 'audio' && <VisualStyleSections clip={clip} />}
      <PropSection id="canvasBg">{(clip.type === 'video' || clip.type === 'image') && <CanvasBackgroundSection clip={clip} project={project} />}{(clip.type === 'video' || clip.type === 'image') && <PhotoFrameSection clip={clip} />}{clip.type === 'image' && <LivePhotoSection clip={clip} project={project} />}</PropSection>
      <PropSection id="adjust">{(clip.type === 'video' || clip.type === 'image' || clip.type === 'compound' || (clip.type === 'adjustment' && !region)) && <AdjustSection clip={clip} />}</PropSection>
      <PropSection id="color">{(clip.type === 'video' || clip.type === 'image' || clip.type === 'compound' || (clip.type === 'adjustment' && !region)) && <ColorSection clip={clip} />}</PropSection>
      <PropSection id="animation">{(clip.type === 'video' || clip.type === 'image' || clip.type === 'shape' || clip.type === 'compound') && <AnimationSection clip={clip} />}</PropSection>
      <MotionSections clip={clip} project={project} />
      <PropSection id="effects">{clip.type !== 'audio' && !region && <EffectsProperties clip={clip} />}</PropSection>
      {(clip.type === 'audio' || clip.type === 'video') && <AudioProperties clip={clip} project={project} />}
      <PropSection id="keyframes"><KeyframeSection clip={clip} /></PropSection>
      </PropTabProvider>
    </>
  )
}

/** One click to set the project frame rate to the footage's (e.g. 59.94 for phone clips that probe as 59.6). */
function MatchFootageFps({ project }: { project: Project }) {
  const fps = footageFps(project)
  if (fps == null || fps === project.settings.fps) return null
  return (
    <>
      <span />
      <span>
        <button
          className="btn btn--small"
          data-testid="match-footage-fps"
          title="Your clips were recorded at this frame rate. Exports default to the project frame rate."
          onClick={() => editorStore.getState().apply('Match footage frame rate', (p) => void (p.settings.fps = fps))}
        >
          Use {fps} fps (footage)
        </button>
      </span>
    </>
  )
}

function ProjectProperties({ project }: { project: Project }) {
  const bg = project.settings.background
  return (
    <div className="prop-section">
      <div className="prop-section__title">Project</div>
      <div className="prop-kv">
        <CanvasSizeFields project={project} />
        <span>Frame rate</span>
        <span>
          <select
            value={project.settings.fps}
            aria-label="Frame rate"
            onChange={(e) => editorStore.getState().apply('Frame rate', (p) => void (p.settings.fps = Number(e.target.value)))}
          >
            {[...new Set([...FPS_PRESETS, project.settings.fps])].sort((a, b) => a - b).map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </span>
        <MatchFootageFps project={project} />
        <span>Background</span>
        <span className="prop-inline">
          <select
            value={bg.type}
            aria-label="Canvas background type"
            onChange={(e) => {
              const r = editorStore
                .getState()
                .apply('Canvas background', (p) => {
                  const v = e.target.value
                  if (v === 'pattern') return void (p.settings.background = defaultPattern())
                  if (v === 'image') {
                    const photo = firstPhotoBackground(p)
                    if (!photo) throw new Error('Import a photo first to use it as the background')
                    return void (p.settings.background = photo)
                  }
                  p.settings.background = v === 'blur' ? { type: 'blur', amount: 0.5 } : v === 'transparent' ? { type: 'transparent' } : { type: 'color', color: '#000000' }
                })
              if (!r.ok) toast(r.error, 'error')
            }}
            data-testid="project-background"
          >
            <option value="color">Color</option>
            <option value="blur">Blurred video</option>
            <option value="transparent">Transparent</option>
            <option value="pattern">Pattern</option>
            <option value="image">Photo</option>
          </select>
          {bg.type === 'pattern' || bg.type === 'image' ? (
            <BackgroundStyleFields
              bg={bg}
              project={project}
              mergeKey="bg-style"
              testPrefix="project-bg"
              onChange={(v, label, key) => {
                const r = editorStore.getState().apply(label, (p) => setProjectBackground(p, v), key ? { mergeKey: key } : undefined)
                if (!r.ok) toast(r.error, 'error')
              }}
            />
          ) : bg.type === 'transparent' ? (
            <em className="cl-hint">Exports as PNG, ProRes 4444 or WebM keep transparency</em>
          ) : bg.type === 'color' ? (
            <ColorInput
              value={bg.color}
              aria-label="Canvas background color"
              onChange={(v: string) => editorStore.getState().apply('Background color', (p) => void (p.settings.background = { type: 'color', color: v }), { mergeKey: 'bg-color' })}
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
        <span>Cover</span>
        <span className="prop-inline">
          <button type="button" className="btn btn--small" data-testid="project-cover-btn" onClick={() => runCommand('editCover')}>
            {project.cover ? 'Edit cover…' : 'Choose cover…'}
          </button>
          <button type="button" className="btn btn--small" data-testid="project-versions-btn" onClick={() => runCommand('projectVersions')}>
            Versions…
          </button>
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
  const transitionId = useEditor((s) => s.selection.transitionId ?? null)
  const transition = !selection.length && transitionId ? project.transitions[transitionId] : undefined
  if (transition) {
    return (
      <section className="panel properties" aria-label="Properties">
        <div className="panel__header">
          <span className="panel__title">Transition</span>
        </div>
        <div className="properties__body">
          <TransitionProperties tr={transition} project={project} />
        </div>
      </section>
    )
  }
  return (
    <section className="panel properties" aria-label="Properties">
      <div className="panel__header">
        <span className="panel__title">{clip ? 'Properties' : selection.length > 1 ? `${selection.length} clips selected` : 'Project'}</span>
      </div>
      <div className="properties__body">
        {clip ? <ClipProperties clip={clip} project={project} /> : selection.length > 1 ? (
          <>
            <MultiSelectionTools project={project} ids={selection} />
            <MultiClipProperties project={project} ids={selection} />
          </>
        ) : <ProjectProperties project={project} />}
      </div>
    </section>
  )
}
