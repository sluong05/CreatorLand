/**
 * Properties for layering and compositing a visual clip: blend mode, alignment,
 * crop, rounded corners, background, border, shadow, mask and chroma key.
 * Numeric values that are keyframed get a keyframe at the playhead (via
 * setAnimatable) instead of overwriting the animation.
 */
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  Crop as CropIcon,
  RotateCcw
} from 'lucide-react'
import { getAnimatable, setAnimatable } from '@core/composition/canvasEdit'
import { resolveFrame } from '@core/composition/resolve'
import { boxBounds } from '@core/composition/geometry'
import type { BlendMode, LumaKey, TrackMatte, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { AnimatedField } from '../keyframes/AnimatedField'
import { IconButton } from '../../ui/IconButton'
import { useCropMode } from '../preview/CanvasOverlay'
import { applyCropRatio, useCropRatio } from '../preview/cropRatio'
import { CROP_RATIOS } from '@core/composition/quickActions'
import { measureText } from '../preview/textLayout'
import { MaskSection } from './MaskSection'
import { Pipette } from 'lucide-react'
import { autoKeyColor, useKeyPicker } from '../preview/KeyPicker'
import { ColorInput } from '../../ui/ColorInput'
import { GroupResetButton } from './GroupResetButton'
import { PropSection } from './propTabs'
import { CutoutSection } from '../ai/CutoutSection'

/** Arms the preview eyedropper: the next click on the player picks the key colour from this clip. */
function KeyPickButton({ clipId }: { clipId: string }) {
  const armed = useKeyPicker((s) => s.clipId === clipId && s.mode === 'key')
  const set = useKeyPicker((s) => s.set)
  return (
    <button
      type="button"
      className={`btn btn--small${armed ? ' is-on' : ''}`}
      data-testid="chroma-pick"
      aria-pressed={armed}
      data-tooltip="Pick the colour to remove: click this, then click the background in the player (Esc cancels)"
      onClick={() => set(armed ? null : clipId)}
    >
      <Pipette size={13} /> {armed ? 'Click the player…' : 'Pick'}
    </button>
  )
}

const BLEND_MODES: { id: BlendMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'darken', label: 'Darken' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'color-dodge', label: 'Color dodge' },
  { id: 'color-burn', label: 'Color burn' },
  { id: 'hard-light', label: 'Hard light' },
  { id: 'soft-light', label: 'Soft light' },
  { id: 'difference', label: 'Difference' },
  { id: 'exclusion', label: 'Exclusion' },
  { id: 'add', label: 'Add (linear dodge)' },
  { id: 'linear-burn', label: 'Linear burn' },
  { id: 'subtract', label: 'Subtract' },
  { id: 'divide', label: 'Divide' },
  { id: 'hue', label: 'Hue' },
  { id: 'saturation', label: 'Saturation' },
  { id: 'color', label: 'Color' },
  { id: 'luminosity', label: 'Luminosity' }
]

let seq = 0
const once = (name: string) => `${name}-${++seq}`

function edit(id: string, label: string, key: string, fn: (c: VisualClip, local: number) => void) {
  const st = editorStore.getState()
  st.apply(
    label,
    (p) => {
      const c = p.clips[id] as VisualClip | undefined
      if (!c || c.type === ('audio' as string)) return
      fn(c, Math.max(0, Math.min(c.duration - 1, st.playhead - c.start)))
    },
    { mergeKey: key }
  )
}

/** Cutout edge refinement (MK-013): shrink/expand and feather the layer's transparency. */
function MatteEdgeSection({ clip }: { clip: VisualClip }) {
  const m = clip.visual.matte ?? { choke: 0, feather: 0 }
  const set = (label: string, key: string, patch: Partial<{ choke: number; feather: number }>) =>
    edit(clip.id, label, key, (c) => {
      const next = { choke: 0, feather: 0, ...(c.visual.matte ?? {}), ...patch }
      if (Math.abs(next.choke) < 0.5 && next.feather <= 0.05) delete c.visual.matte
      else c.visual.matte = next
    })
  return (
    <div className="prop-section" data-testid="matte-edge-section">
      <div className="prop-section__title">Cutout edge</div>
      <div className="prop-grid">
        <NumberField
          label="Shrink"
          value={m.choke}
          precision={0}
          suffix=" px"
          min={-20}
          max={20}
          step={1}
          onChange={(val, k) => set('Cutout edge shrink', k, { choke: Math.round(Math.max(-20, Math.min(20, val))) })}
        />
        <NumberField label="Feather" value={m.feather} precision={1} suffix=" px" min={0} max={20} step={0.5} onChange={(val, k) => set('Cutout edge feather', k, { feather: Math.max(0, Math.min(20, val)) })} />
      </div>
      <p className="library-note">For cutouts and chroma key: Shrink removes a halo (negative values grow the edge), Feather softens it.</p>
    </div>
  )
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="prop-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      {label}
    </label>
  )
}

function Color({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  return (
    <label className="num-field">
      <span className="num-field__label">{label}</span>
      <ColorInput value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} aria-label={label} onChange={(v: string) => onChange(v)} />
    </label>
  )
}

export function VisualStyleSections({ clip }: { clip: VisualClip }) {
  const playhead = useEditor((s) => s.playhead)
  const cropId = useCropMode((s) => s.clipId)
  const setCrop = useCropMode((s) => s.set)
  const local = Math.max(0, Math.min(clip.duration - 1, playhead - clip.start))
  const v = clip.visual
  const isMedia = clip.type === 'video' || clip.type === 'image'

  /** Align the layer's on-canvas bounds to a canvas edge/centre. */
  const align = (axis: 'x' | 'y', where: 0 | 0.5 | 1) => {
    const p = editorStore.getState().project
    const layer = resolveFrame(p, playhead, { measureText }).layers.find((l) => l.clipId === clip.id)
    if (!layer) return
    const b = boxBounds(layer.box)
    const size = axis === 'x' ? p.settings.width : p.settings.height
    const lo = axis === 'x' ? b.left : b.top
    const hi = axis === 'x' ? b.right : b.bottom
    const delta = where === 0 ? -lo : where === 1 ? size - hi : size / 2 - (lo + hi) / 2
    edit(clip.id, 'Align', once('align'), (c, l) => {
      const path = `visual.transform.${axis}`
      setAnimatable(c, path, getAnimatable(c, path, l) + delta / size, l)
    })
  }

  const isAdjustment = clip.type === 'adjustment'

  return (
    <>
      {!isAdjustment && (
        <PropSection id="layer">
        <div className="prop-section">
          <div className="prop-title-row">
            <span className="prop-section__title">Layer</span>
            <GroupResetButton clipId={clip.id} group="blend" />
          </div>
          <div className="prop-row">
            <select
              value={v.blendMode}
              aria-label="Blend mode"
              data-tooltip="Blend mode"
              onChange={(e) => edit(clip.id, 'Blend mode', once('blend'), (c) => void (c.visual.blendMode = e.target.value as BlendMode))}
            >
              {BLEND_MODES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            <TrackMatteSelect clip={clip} />
            <IconButton
              icon={<RotateCcw size={14} />}
              label="Reset position, size and rotation"
              onClick={() =>
                edit(clip.id, 'Reset transform', once('reset'), (c) => {
                  for (const k of ['x', 'y', 'scaleX', 'scaleY', 'rotation']) delete c.keyframes[`visual.transform.${k}`]
                  Object.assign(c.visual.transform, { x: 0.5, y: 0.5, scaleX: 1, scaleY: 1, rotation: 0 })
                })
              }
            />
          </div>
          <div className="prop-row" role="group" aria-label="Align to canvas">
            <IconButton icon={<AlignStartVertical size={14} />} label="Align left" onClick={() => align('x', 0)} />
            <IconButton icon={<AlignCenterVertical size={14} />} label="Align horizontal centre" onClick={() => align('x', 0.5)} />
            <IconButton icon={<AlignEndVertical size={14} />} label="Align right" onClick={() => align('x', 1)} />
            <IconButton icon={<AlignStartHorizontal size={14} />} label="Align top" onClick={() => align('y', 0)} />
            <IconButton icon={<AlignCenterHorizontal size={14} />} label="Align vertical centre" onClick={() => align('y', 0.5)} />
            <IconButton icon={<AlignEndHorizontal size={14} />} label="Align bottom" onClick={() => align('y', 1)} />
          </div>
        </div>
        </PropSection>
      )}

      {isMedia && (
        <PropSection id="crop">
        <div className="prop-section">
          <div className="prop-section__title">Crop</div>
          <div className="prop-row">
            <IconButton
              icon={<CropIcon size={14} />}
              label={cropId === clip.id ? 'Finish cropping (Enter)' : 'Crop on canvas (or double-click the layer)'}
              active={cropId === clip.id}
              onClick={() => setCrop(cropId === clip.id ? null : clip.id)}
            />
            <button
              type="button"
              className="btn btn--small"
              onClick={() =>
                edit(clip.id, 'Reset crop', once('crop-reset'), (c) => {
                  for (const s of ['left', 'top', 'right', 'bottom'] as const) {
                    delete c.keyframes[`visual.crop.${s}`]
                    c.visual.crop[s] = 0
                  }
                })
              }
            >
              Reset crop
            </button>
            <CropRatioSelect clipId={clip.id} />
          </div>
          <div className="prop-grid">
            {(['left', 'top', 'right', 'bottom'] as const).map((s) => (
              <AnimatedField key={s} clip={clip} path={`visual.crop.${s}`} label={s[0].toUpperCase() + s.slice(1)} undoLabel="Crop" displayScale={100} precision={1} suffix="%" min={0} max={0.98} />
            ))}
            {/* Straighten (VE-012): rotate + zoom so no corner shows the background. */}
            <div data-testid="straighten">
              <AnimatedField
                clip={clip}
                path="visual.transform.straighten"
                label="Straighten"
                undoLabel="Straighten"
                suffix="°"
                precision={1}
                min={-45}
                max={45}
                step={0.5}
                onChange={(val, k) =>
                  edit(clip.id, 'Straighten', k, (c, l) => {
                    if (typeof c.visual.transform.straighten !== 'number') c.visual.transform.straighten = 0
                    setAnimatable(c, 'visual.transform.straighten', Math.max(-45, Math.min(45, val)), l)
                  })
                }
              />
            </div>
          </div>
        </div>
        </PropSection>
      )}

      {clip.type !== 'text' && !isAdjustment && (
        <PropSection id="style">
        <div className="prop-section">
          <div className="prop-title-row">
            <span className="prop-section__title">Style</span>
            <GroupResetButton clipId={clip.id} group="style" />
          </div>
          <div className="prop-grid">
            <NumberField label="Corners" value={v.cornerRadius} displayScale={100} suffix="%" min={0} max={0.5} onChange={(val, k) => edit(clip.id, 'Corner radius', k, (c) => void (c.visual.cornerRadius = val))} />
          </div>
          <Check
            label="Background fill"
            checked={v.backgroundColor != null}
            onChange={(on) => edit(clip.id, 'Background fill', once('bgfill'), (c) => void (c.visual.backgroundColor = on ? '#ffffff' : null))}
          />
          {v.backgroundColor != null && (
            <div className="prop-grid">
              <Color label="Fill" value={v.backgroundColor} onChange={(col) => edit(clip.id, 'Background fill', `bg-${clip.id}`, (c) => void (c.visual.backgroundColor = col))} />
            </div>
          )}
          <Check label="Border" checked={v.border.enabled} onChange={(on) => edit(clip.id, 'Border', once('border'), (c) => void (c.visual.border.enabled = on))} />
          {v.border.enabled && (
            <div className="prop-grid">
              <Color label="Color" value={v.border.color} onChange={(col) => edit(clip.id, 'Border color', `bc-${clip.id}`, (c) => void (c.visual.border.color = col))} />
              <NumberField label="Width" value={v.border.width} displayScale={1000} precision={1} min={0} max={0.1} onChange={(val, k) => edit(clip.id, 'Border width', k, (c) => void (c.visual.border.width = val))} />
            </div>
          )}
          <Check label="Shadow" checked={v.shadow.enabled} onChange={(on) => edit(clip.id, 'Shadow', once('shadow'), (c) => void (c.visual.shadow.enabled = on))} />
          {v.shadow.enabled && (
            <div className="prop-grid">
              <Color label="Color" value={v.shadow.color} onChange={(col) => edit(clip.id, 'Shadow color', `sc-${clip.id}`, (c) => void (c.visual.shadow.color = col))} />
              <NumberField label="Opacity" value={v.shadow.opacity} displayScale={100} suffix="%" min={0} max={1} onChange={(val, k) => edit(clip.id, 'Shadow', k, (c) => void (c.visual.shadow.opacity = val))} />
              <NumberField label="Blur" value={v.shadow.blur} displayScale={1000} precision={0} min={0} max={0.2} onChange={(val, k) => edit(clip.id, 'Shadow', k, (c) => void (c.visual.shadow.blur = val))} />
              <NumberField label="X" value={v.shadow.offsetX} displayScale={1000} precision={0} min={-0.2} max={0.2} onChange={(val, k) => edit(clip.id, 'Shadow', k, (c) => void (c.visual.shadow.offsetX = val))} />
              <NumberField label="Y" value={v.shadow.offsetY} displayScale={1000} precision={0} min={-0.2} max={0.2} onChange={(val, k) => edit(clip.id, 'Shadow', k, (c) => void (c.visual.shadow.offsetY = val))} />
            </div>
          )}
        </div>
        </PropSection>
      )}

      {clip.type !== 'text' && <PropSection id="mask"><MaskSection clip={clip} /></PropSection>}

      {isMedia && (
        <PropSection id="chroma">
        <CutoutSection clip={clip} />
        <div className="prop-section">
          <div className="prop-title-row">
            <span className="prop-section__title">Chroma key</span>
            <GroupResetButton clipId={clip.id} group="chromaKey" />
          </div>
          <Check label="Remove color (green screen)" checked={v.chromaKey.enabled} onChange={(on) => edit(clip.id, 'Chroma key', once('ck'), (c) => void (c.visual.chromaKey.enabled = on))} />
          {v.chromaKey.enabled && (
            <div className="prop-grid">
              <Color label="Key" value={v.chromaKey.color} onChange={(col) => edit(clip.id, 'Key color', `ckc-${clip.id}`, (c) => void (c.visual.chromaKey.color = col))} />
              <KeyPickButton clipId={clip.id} />
              <button
                type="button"
                className="btn btn--small"
                data-testid="chroma-auto"
                data-tooltip="Find the background colour automatically (the most saturated colour around the clip's edges)"
                onClick={() => void autoKeyColor(clip.id)}
              >
                Auto
              </button>
              <AnimatedField clip={clip} path="visual.chromaKey.similarity" label="Strength" undoLabel="Chroma key" displayScale={100} suffix="%" min={0} max={1} />
              <AnimatedField clip={clip} path="visual.chromaKey.smoothness" label="Edges" undoLabel="Chroma key" displayScale={100} suffix="%" min={0} max={1} />
              <AnimatedField clip={clip} path="visual.chromaKey.spill" label="Spill" undoLabel="Chroma key" displayScale={100} suffix="%" min={0} max={1} />
            </div>
          )}
          <LumaKeyFields clip={clip} />
        </div>
        </PropSection>
      )}

      {isMedia && <MatteEdgeSection clip={clip} />}
    </>
  )
}

const DEFAULT_LUMA_KEY: LumaKey = { enabled: true, threshold: 0.1, softness: 0.1, invert: false }

/** Luma key (MK-021): remove dark (or bright) pixels; threshold and softness are keyframable. */
function LumaKeyFields({ clip }: { clip: VisualClip }) {
  const lk = clip.visual.lumaKey
  const on = !!lk?.enabled
  return (
    <div data-testid="luma-key">
      <Check
        label="Remove dark areas (luma key)"
        checked={on}
        onChange={(val) =>
          edit(clip.id, 'Luma key', once('lk'), (c) => {
            c.visual.lumaKey = { ...DEFAULT_LUMA_KEY, ...(c.visual.lumaKey ?? {}), enabled: val }
          })
        }
      />
      {on && (
        <div className="prop-grid">
          <AnimatedField clip={clip} path="visual.lumaKey.threshold" label="Threshold" undoLabel="Luma key" displayScale={100} suffix="%" min={0} max={1} />
          <AnimatedField clip={clip} path="visual.lumaKey.softness" label="Softness" undoLabel="Luma key" displayScale={100} suffix="%" min={0} max={1} />
          <Check label="Remove bright areas instead" checked={!!lk?.invert} onChange={(val) => edit(clip.id, 'Luma key', once('lki'), (c) => void (c.visual.lumaKey && (c.visual.lumaKey.invert = val)))} />
        </div>
      )}
    </div>
  )
}

/** Track matte (MK-020): use the layer on the track above as this layer's matte. */
function TrackMatteSelect({ clip }: { clip: VisualClip }) {
  const tm = clip.visual.trackMatte ?? null
  const value = tm ? `${tm.mode}${tm.invert ? '-inv' : ''}` : 'none'
  return (
    <select
      value={value}
      aria-label="Track matte"
      data-testid="track-matte"
      data-tooltip="Show this layer only through the layer on the track above (that layer is then hidden)"
      onChange={(e) =>
        edit(clip.id, 'Track matte', once('tm'), (c) => {
          const v = e.target.value
          if (v === 'none') delete c.visual.trackMatte
          else c.visual.trackMatte = { mode: v.startsWith('luma') ? 'luma' : 'alpha', invert: v.endsWith('-inv') } as TrackMatte
        })
      }
    >
      <option value="none">No track matte</option>
      <option value="alpha">Alpha matte (layer above)</option>
      <option value="alpha-inv">Inverted alpha matte</option>
      <option value="luma">Luma matte (layer above)</option>
      <option value="luma-inv">Inverted luma matte</option>
    </select>
  )
}

/** Crop ratio presets (VE-011): a centred crop at the ratio; crop-dragging then keeps it. */
function CropRatioSelect({ clipId }: { clipId: string }) {
  const locked = useCropRatio((s) => (s.clipId === clipId ? s.aspect : null))
  return (
    <select
      aria-label="Crop ratio"
      data-testid="crop-ratio"
      data-tooltip="Crop to a ratio (dragging the crop handles then keeps it)"
      value={locked === null ? 'free' : String(locked)}
      onChange={(e) => {
        const v = e.target.value
        if (v === 'free') return useCropRatio.getState().set(null, null)
        const preset = CROP_RATIOS.find((r) => String(r.aspect) === v)
        if (preset) applyCropRatio([clipId], preset.aspect)
      }}
    >
      <option value="free">Free</option>
      {CROP_RATIOS.filter((r) => r.aspect !== null).map((r) => (
        <option key={r.label} value={String(r.aspect)}>
          {r.label}
        </option>
      ))}
    </select>
  )
}
