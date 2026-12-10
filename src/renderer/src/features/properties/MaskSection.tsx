/**
 * Mask section of the properties panel: shape picker (rectangle with rounded
 * corners, ellipse, linear, mirror, star, polygon, heart, text, pen), invert,
 * and the keyframable geometry (position, size, rotation, feather, expand,
 * roundness, star inner radius). Pen masks are drawn on the preview canvas
 * (usePenMode); the whole path is keyed with one diamond ("Path").
 */
import { PenTool, Trash2 } from 'lucide-react'
import { setAnimatable } from '@core/composition/canvasEdit'
import { initialMaskGeometry, maskWithDefaults, MASK_SHAPES } from '@core/mask/shapes'
import { clearPath, pointPath, POINT_KEYS } from '@core/mask/penOps'
import type { MaskCombine, MaskShape, VisualClip } from '@core/model/types'
import { addExtraMask, EXTRA_MASK_SHAPES, MASK_COMBINE_MODES, removeExtraMask } from '@core/mask/combine'
import { Plus, X } from 'lucide-react'
import { editorStore } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { AnimatedField } from '../keyframes/AnimatedField'
import { KeyframeButton } from '../keyframes/KeyframeButton'
import { applyKf, clipLocal } from '../keyframes/keyframeState'
import { useFonts } from '../text/fonts'
import { usePenMode } from '../mask/penMode'
import { useMaskEdit } from '../mask/maskEditMode'
import { Move } from 'lucide-react'
import { GroupResetButton } from './GroupResetButton'

let seq = 0
const once = (name: string) => `${name}-${++seq}`

/** Edit the clip's mask (missing newer fields are filled first, so older projects can animate them). */
function editMask(id: string, label: string, key: string, fn: (c: VisualClip, local: number) => void) {
  const playhead = editorStore.getState().playhead
  applyKf(
    label,
    (p) => {
      const c = p.clips[id] as VisualClip | undefined
      if (!c || !('visual' in c)) return
      Object.assign(c.visual.mask, { ...maskWithDefaults(c.visual.mask), ...stripUndefined(c.visual.mask) })
      fn(c, clipLocal(c, playhead).local)
    },
    key
  )
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange(v: boolean): void; testId?: string }) {
  return (
    <label className="prop-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} data-testid={testId} />
      {label}
    </label>
  )
}

export function MaskSection({ clip }: { clip: VisualClip }) {
  const m = maskWithDefaults(clip.visual.mask)
  const penId = usePenMode((s) => s.clipId)
  const setPen = usePenMode((s) => s.set)
  const maskEditOn = useMaskEdit((s) => s.clipId === clip.id)
  const setMaskEdit = useMaskEdit((s) => s.set)
  const fonts = useFonts()
  const shape = m.shape
  const animatedField = (path: string, label: string, undo: string, extra: Record<string, unknown>) => (
    <AnimatedField
      clip={clip}
      path={path}
      label={label}
      undoLabel={undo}
      {...extra}
      onChange={(v, k) => editMask(clip.id, undo, k, (c, local) => setAnimatable(c, path, v, local))}
    />
  )
  const isPen = shape === 'pen'
  const penOn = isPen && penId === clip.id
  const pathPaths = m.points.flatMap((_, i) => POINT_KEYS.map((k) => pointPath(i, k)))
  const fontList = fonts.includes(m.fontFamily) ? fonts : [m.fontFamily, ...fonts]
  return (
    <div className="prop-section" data-testid="mask-section">
      <div className="prop-title-row">
        <span className="prop-section__title">Mask</span>
        <GroupResetButton clipId={clip.id} group="mask" />
      </div>
      <div className="prop-row">
        <select
          value={shape}
          aria-label="Mask shape"
          data-testid="mask-shape"
          onChange={(e) => {
            const next = e.target.value as MaskShape
            editMask(clip.id, 'Mask', once('mask'), (c) => {
              const mk = c.visual.mask
              const fromNone = mk.shape === 'none'
              // Pen paths live in the mask's unit box: start it covering the layer.
              if (next !== 'none' && (fromNone || (next === 'pen' && !(mk.points?.length ?? 0)) || (mk.shape === 'pen' && next !== 'pen'))) {
                Object.assign(mk, initialMaskGeometry(next))
                for (const k of ['centerX', 'centerY', 'width', 'height', 'rotation']) delete c.keyframes[`visual.mask.${k}`]
              }
              if (next === 'star' && fromNone) mk.sides = 5
              if (next === 'polygon' && (mk.sides ?? 5) === 5 && fromNone) mk.sides = 6
              mk.shape = next
            })
            setPen(next === 'pen' ? clip.id : null)
            setMaskEdit(next !== 'pen' && next !== 'none' ? clip.id : null)
          }}
        >
          {MASK_SHAPES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        {shape !== 'none' && !isPen && (
          <button
            type="button"
            className={maskEditOn ? 'btn btn--primary btn--small' : 'btn btn--small'}
            data-testid="mask-edit-toggle"
            aria-pressed={maskEditOn}
            data-tooltip="Move, resize, rotate and feather the mask with handles on the player (Enter or Esc to finish)"
            onClick={() => setMaskEdit(maskEditOn ? null : clip.id)}
          >
            <Move size={13} /> {maskEditOn ? 'Done' : 'Adjust on player'}
          </button>
        )}
        {shape !== 'none' && <Check label="Invert" testId="mask-invert" checked={m.invert} onChange={(on) => editMask(clip.id, 'Invert mask', once('minv'), (c) => void (c.visual.mask.invert = on))} />}
      </div>

      {isPen && (
        <div className="mask-pen">
          <div className="prop-row">
            <button
              type="button"
              className={penOn ? 'btn btn--primary btn--small' : 'btn btn--small'}
              data-testid="mask-pen-toggle"
              aria-pressed={penOn}
              onClick={() => setPen(penOn ? null : clip.id)}
            >
              <PenTool size={13} /> {penOn ? 'Done drawing' : 'Draw / edit path'}
            </button>
            <span className="mask-pen__count" data-testid="mask-pen-count">
              {m.points.length} point{m.points.length === 1 ? '' : 's'}
            </span>
            {m.points.length > 0 && (
              <button type="button" className="btn btn--small" data-testid="mask-pen-clear" onClick={() => editMask(clip.id, 'Clear mask path', once('mclear'), (c) => clearPath(c))}>
                <Trash2 size={12} /> Clear
              </button>
            )}
          </div>
          {m.points.length >= 3 && (
            <div className="kf-field mask-pen__keys">
              <span className="num-field__label">Path</span>
              <KeyframeButton clip={clip} paths={pathPaths} label="Mask path" />
            </div>
          )}
          <p className="library-note">
            {penOn
              ? m.closed
                ? 'Drag points or handles. Double-click a point to make it smooth or sharp; select a point and press Delete to remove it. Alt-drag a handle to break it.'
                : 'Click on the preview to add points (drag while clicking for a curve). Click the first point to close the path. Enter or Esc to finish.'
              : 'Click "Draw / edit path" then click on the preview to place points.'}
          </p>
        </div>
      )}

      {shape === 'text' && (
        <div className="mask-text">
          <textarea
            className="prop-textarea"
            rows={2}
            value={m.text}
            aria-label="Mask text"
            data-testid="mask-text"
            onChange={(e) => editMask(clip.id, 'Mask text', `mtext-${clip.id}`, (c) => void (c.visual.mask.text = e.target.value))}
          />
          <div className="prop-row">
            <select value={m.fontFamily} aria-label="Mask font" style={{ fontFamily: m.fontFamily }} onChange={(e) => editMask(clip.id, 'Mask font', once('mfont'), (c) => void (c.visual.mask.fontFamily = e.target.value))}>
              {fontList.map((f) => (
                <option key={f} value={f} style={{ fontFamily: `"${f}"` }}>
                  {f}
                </option>
              ))}
            </select>
            <Check label="Bold" checked={m.bold} onChange={(on) => editMask(clip.id, 'Mask font', once('mbold'), (c) => void (c.visual.mask.bold = on))} />
          </div>
        </div>
      )}

      {shape !== 'none' && (
        <div className="prop-grid">
          {animatedField('visual.mask.centerX', 'X', 'Mask position', { displayScale: 100, precision: 1, suffix: '%' })}
          {animatedField('visual.mask.centerY', 'Y', 'Mask position', { displayScale: 100, precision: 1, suffix: '%' })}
          {shape !== 'linear' && animatedField('visual.mask.width', isPen ? 'Scale W' : 'W', 'Mask size', { displayScale: 100, suffix: '%', min: 0 })}
          {shape !== 'linear' && animatedField('visual.mask.height', isPen ? 'Scale H' : 'H', 'Mask size', { displayScale: 100, suffix: '%', min: 0 })}
          {animatedField('visual.mask.rotation', 'Rotate', 'Mask rotation', { suffix: '°' })}
          {animatedField('visual.mask.feather', 'Feather', 'Mask feather', { displayScale: 100, suffix: '%', min: 0, max: 1 })}
          {animatedField('visual.mask.expansion', 'Expand', 'Mask expand', { displayScale: 100, precision: 1, suffix: '%', min: -0.5, max: 0.5 })}
          {(shape === 'rectangle' || shape === 'star' || shape === 'polygon') && animatedField('visual.mask.roundness', 'Round', 'Mask roundness', { displayScale: 100, suffix: '%', min: 0, max: 1 })}
          {shape === 'star' && animatedField('visual.mask.innerRadius', 'Inner', 'Star inner radius', { displayScale: 100, suffix: '%', min: 0.05, max: 1 })}
          {(shape === 'star' || shape === 'polygon') && (
            <NumberField
              label={shape === 'star' ? 'Points' : 'Sides'}
              value={m.sides}
              precision={0}
              min={3}
              max={24}
              step={1}
              onChange={(v, k) => editMask(clip.id, shape === 'star' ? 'Star points' : 'Polygon sides', k, (c) => void (c.visual.mask.sides = Math.round(v)))}
            />
          )}
        </div>
      )}
      <ExtraMasks clip={clip} />
    </div>
  )
}

/** Edit extra mask `mid` of clip `id` (MK-017). */
function editExtra(id: string, mid: string, label: string, key: string, fn: (m: NonNullable<VisualClip['visual']['masks']>[number], c: VisualClip) => void) {
  editMask(id, label, key, (c) => {
    const m = c.visual.masks?.find((x) => x.id === mid)
    if (m) fn(m, c)
  })
}

/** Extra masks combined with the first one: Add (union), Subtract, Intersect (MK-017). */
function ExtraMasks({ clip }: { clip: VisualClip }) {
  const list = clip.visual.masks ?? []
  const shapes = MASK_SHAPES.filter((s) => EXTRA_MASK_SHAPES.has(s.id))
  return (
    <div className="mask-extra" data-testid="mask-extra">
      {list.map((raw, i) => {
        const m = maskWithDefaults(raw)
        const base = `visual.masks.${raw.id}`
        const field = (k: string, label: string, undo: string, extra: Record<string, unknown>) => (
          <AnimatedField
            clip={clip}
            path={`${base}.${k}`}
            label={label}
            undoLabel={undo}
            {...extra}
            onChange={(v, key) => editMask(clip.id, undo, key, (c, local) => setAnimatable(c, `${base}.${k}`, v, local))}
          />
        )
        return (
          <div key={raw.id} className="mask-extra__item" data-testid={`mask-extra-${i}`}>
            <div className="prop-row">
              <span className="prop-section__title">Mask {i + 2}</span>
              <select
                value={raw.mode}
                aria-label={`Mask ${i + 2} combine mode`}
                data-testid={`mask-extra-mode-${i}`}
                onChange={(e) => editExtra(clip.id, raw.id, 'Mask mode', once('mmode'), (x) => void (x.mode = e.target.value as MaskCombine))}
              >
                {MASK_COMBINE_MODES.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
              <select
                value={raw.shape}
                aria-label={`Mask ${i + 2} shape`}
                data-testid={`mask-extra-shape-${i}`}
                onChange={(e) => editExtra(clip.id, raw.id, 'Mask shape', once('mshape'), (x) => void (x.shape = e.target.value as MaskShape))}
              >
                {shapes.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
              <Check label="Invert" checked={m.invert} onChange={(on) => editExtra(clip.id, raw.id, 'Invert mask', once('minv'), (x) => void (x.invert = on))} />
              <button
                type="button"
                className="btn btn--small"
                aria-label={`Remove mask ${i + 2}`}
                data-testid={`mask-extra-remove-${i}`}
                onClick={() => editMask(clip.id, 'Remove mask', once('mrem'), (c) => removeExtraMask(c, raw.id))}
              >
                <X size={12} />
              </button>
            </div>
            {m.shape === 'text' && (
              <input
                className="prop-input"
                value={m.text}
                aria-label={`Mask ${i + 2} text`}
                onChange={(e) => editExtra(clip.id, raw.id, 'Mask text', `mxtext-${raw.id}`, (x) => void (x.text = e.target.value))}
              />
            )}
            <div className="prop-grid">
              {field('centerX', 'X', 'Mask position', { displayScale: 100, precision: 1, suffix: '%' })}
              {field('centerY', 'Y', 'Mask position', { displayScale: 100, precision: 1, suffix: '%' })}
              {m.shape !== 'linear' && field('width', 'W', 'Mask size', { displayScale: 100, suffix: '%', min: 0 })}
              {m.shape !== 'linear' && field('height', 'H', 'Mask size', { displayScale: 100, suffix: '%', min: 0 })}
              {field('rotation', 'Rotate', 'Mask rotation', { suffix: '°' })}
              {field('feather', 'Feather', 'Mask feather', { displayScale: 100, suffix: '%', min: 0, max: 1 })}
              {field('expansion', 'Expand', 'Mask expand', { displayScale: 100, precision: 1, suffix: '%', min: -0.5, max: 0.5 })}
              {(m.shape === 'rectangle' || m.shape === 'star' || m.shape === 'polygon') && field('roundness', 'Round', 'Mask roundness', { displayScale: 100, suffix: '%', min: 0, max: 1 })}
            </div>
          </div>
        )
      })}
      <button
        type="button"
        className="btn btn--small"
        data-testid="mask-add"
        data-tooltip="Add another mask; it adds to, cuts from or intersects with the masks above"
        onClick={() => editMask(clip.id, 'Add mask', once('madd'), (c) => void addExtraMask(c, 'ellipse', 'add'))}
      >
        <Plus size={12} /> Add mask
      </button>
    </div>
  )
}
