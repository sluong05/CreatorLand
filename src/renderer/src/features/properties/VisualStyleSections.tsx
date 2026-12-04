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
import type { BlendMode, MaskShape, VisualClip } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { useCropMode } from '../preview/CanvasOverlay'
import { measureText } from '../preview/textLayout'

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
  { id: 'add', label: 'Add' }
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
      <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} aria-label={label} onChange={(e) => onChange(e.target.value)} />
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
  const num = (path: string) => getAnimatable(clip, path, local)
  const setNum = (label: string, path: string) => (val: number, key: string) => edit(clip.id, label, key, (c, l) => setAnimatable(c, path, val, l))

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

  return (
    <>
      <div className="prop-section">
        <div className="prop-section__title">Layer</div>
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

      {isMedia && (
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
          </div>
          <div className="prop-grid">
            {(['left', 'top', 'right', 'bottom'] as const).map((s) => (
              <NumberField key={s} label={s[0].toUpperCase() + s.slice(1)} value={num(`visual.crop.${s}`)} displayScale={100} precision={1} suffix="%" min={0} max={0.98} onChange={setNum('Crop', `visual.crop.${s}`)} />
            ))}
          </div>
        </div>
      )}

      {clip.type !== 'text' && (
        <div className="prop-section">
          <div className="prop-section__title">Style</div>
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
      )}

      {clip.type !== 'text' && (
        <div className="prop-section">
          <div className="prop-section__title">Mask</div>
          <div className="prop-row">
            <select
              value={v.mask.shape}
              aria-label="Mask shape"
              onChange={(e) =>
                edit(clip.id, 'Mask', once('mask'), (c) => {
                  const shape = e.target.value as MaskShape
                  if (c.visual.mask.shape === 'none' && shape !== 'none') Object.assign(c.visual.mask, { centerX: 0.5, centerY: 0.5, width: shape === 'mirror' ? 1 : 0.6, height: shape === 'mirror' ? 0.4 : 0.6, rotation: 0 })
                  c.visual.mask.shape = shape
                })
              }
            >
              <option value="none">None</option>
              <option value="rectangle">Rectangle</option>
              <option value="ellipse">Circle / ellipse</option>
              <option value="linear">Linear (split)</option>
              <option value="mirror">Mirror (band)</option>
            </select>
            {v.mask.shape !== 'none' && <Check label="Invert" checked={v.mask.invert} onChange={(on) => edit(clip.id, 'Invert mask', once('minv'), (c) => void (c.visual.mask.invert = on))} />}
          </div>
          {v.mask.shape !== 'none' && (
            <div className="prop-grid">
              <NumberField label="X" value={num('visual.mask.centerX')} displayScale={100} precision={1} suffix="%" onChange={setNum('Mask position', 'visual.mask.centerX')} />
              <NumberField label="Y" value={num('visual.mask.centerY')} displayScale={100} precision={1} suffix="%" onChange={setNum('Mask position', 'visual.mask.centerY')} />
              {v.mask.shape !== 'linear' && <NumberField label="W" value={num('visual.mask.width')} displayScale={100} suffix="%" min={0} onChange={setNum('Mask size', 'visual.mask.width')} />}
              {v.mask.shape !== 'linear' && <NumberField label="H" value={num('visual.mask.height')} displayScale={100} suffix="%" min={0} onChange={setNum('Mask size', 'visual.mask.height')} />}
              <NumberField label="Rotate" value={num('visual.mask.rotation')} suffix="°" onChange={setNum('Mask rotation', 'visual.mask.rotation')} />
              <NumberField label="Feather" value={num('visual.mask.feather')} displayScale={100} suffix="%" min={0} max={1} onChange={setNum('Mask feather', 'visual.mask.feather')} />
              {v.mask.shape === 'rectangle' && <NumberField label="Round" value={v.mask.roundness} displayScale={100} suffix="%" min={0} max={1} onChange={(val, k) => edit(clip.id, 'Mask roundness', k, (c) => void (c.visual.mask.roundness = val))} />}
            </div>
          )}
        </div>
      )}

      {isMedia && (
        <div className="prop-section">
          <div className="prop-section__title">Chroma key</div>
          <Check label="Remove color (green screen)" checked={v.chromaKey.enabled} onChange={(on) => edit(clip.id, 'Chroma key', once('ck'), (c) => void (c.visual.chromaKey.enabled = on))} />
          {v.chromaKey.enabled && (
            <div className="prop-grid">
              <Color label="Key" value={v.chromaKey.color} onChange={(col) => edit(clip.id, 'Key color', `ckc-${clip.id}`, (c) => void (c.visual.chromaKey.color = col))} />
              <NumberField label="Strength" value={v.chromaKey.similarity} displayScale={100} suffix="%" min={0} max={1} onChange={(val, k) => edit(clip.id, 'Chroma key', k, (c) => void (c.visual.chromaKey.similarity = val))} />
              <NumberField label="Edges" value={v.chromaKey.smoothness} displayScale={100} suffix="%" min={0} max={1} onChange={(val, k) => edit(clip.id, 'Chroma key', k, (c) => void (c.visual.chromaKey.smoothness = val))} />
              <NumberField label="Spill" value={v.chromaKey.spill} displayScale={100} suffix="%" min={0} max={1} onChange={(val, k) => edit(clip.id, 'Chroma key', k, (c) => void (c.visual.chromaKey.spill = val))} />
            </div>
          )}
        </div>
      )}
    </>
  )
}
