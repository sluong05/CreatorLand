/**
 * Text look sections of the properties panel: one-click style presets
 * (built-in and saved), gradient fill, extra outlines, glow and bubbles, plus
 * colour fields that can be keyframed. Every change is one store edit (undo).
 */
import { useEffect, useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { createId } from '@core/model/ids'
import { evaluateProperty, hexToPacked, packedToHex } from '@core/model/keyframes'
import { BUBBLE_KINDS, TEXT_STYLE_PRESETS, applyTextStyle, defaultBubble, extractTextStyle, type TextStyle } from '@core/text/textLook'
import type { Id, TextBubbleKind, TextClip, TextProps } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { KeyframeButton } from '../keyframes/KeyframeButton'
import { setAnimatedValue } from '../keyframes/AnimatedField'
import { clipLocal } from '../keyframes/keyframeState'
import { useTextStyles } from './textStyles'
import { TEXTURE_KINDS } from '@core/text/wordArt'
import type { TextTextureKind } from '@core/model/types'

let seq = 0
const once = (prefix: string) => `${prefix}-${++seq}`

function editText(id: Id, label: string, key: string, fn: (t: TextProps, c: TextClip) => void) {
  return editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c?.type === 'text') fn(c.text, c)
    },
    { mergeKey: key }
  )
}

const safeHex = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join('')}` : '#ffffff')

function ColorInput({ label, value, onChange, testId }: { label: string; value: string; onChange(v: string): void; testId?: string }) {
  return (
    <label className="num-field">
      <span className="num-field__label">{label}</span>
      <input type="color" value={safeHex(value)} onChange={(e) => onChange(e.target.value)} aria-label={label} data-testid={testId} />
    </label>
  )
}

/** A text colour that can be keyframed ('text.color' / 'text.stroke.color'). */
export function TextColorField({ clip, path, label, testId }: { clip: TextClip; path: 'text.color' | 'text.stroke.color'; label: string; testId?: string }) {
  const playhead = useEditor((s) => s.playhead)
  const { local } = clipLocal(clip, playhead)
  const animated = (clip.keyframes[path]?.length ?? 0) > 0
  const stat = path === 'text.color' ? clip.text.color : clip.text.stroke.color
  const v = animated ? evaluateProperty(clip, path, Math.min(local, Math.max(0, clip.duration - 1))) : undefined
  const value = v !== undefined ? packedToHex(v) : stat
  const set = (hex: string) => {
    const key = `${path}-${clip.id}`
    if (animated) return setAnimatedValue(clip.id, label, path, hexToPacked(hex) ?? 0xffffff, key)
    editText(clip.id, label, key, (t) => {
      if (path === 'text.color') t.color = hex
      else t.stroke.color = hex
    })
  }
  return (
    <div className="kf-field">
      <ColorInput label="Color" value={value} onChange={set} testId={testId} />
      <KeyframeButton clip={clip} paths={[path]} label={label} nav={false} />
    </div>
  )
}

/** CSS approximation of a style for the preset chip (the real look is drawn by the canvas). */
function chipStyle(s: TextStyle): React.CSSProperties {
  const css: React.CSSProperties = { fontWeight: s.fontWeight ?? 700, fontStyle: s.italic ? 'italic' : undefined, textTransform: s.uppercase ? 'uppercase' : undefined, color: s.color ?? '#ffffff' }
  if (s.gradient && s.gradient.colors.length >= 2) {
    css.backgroundImage = `linear-gradient(${90 + s.gradient.angle}deg, ${s.gradient.colors.join(', ')})`
    css.backgroundClip = 'text'
    css.WebkitBackgroundClip = 'text'
    css.color = 'transparent'
  }
  const shadows: string[] = []
  if (s.glow) shadows.push(`0 0 6px ${s.glow.color}`, `0 0 2px ${s.glow.color}`)
  if (s.shadow?.enabled) shadows.push(`${s.shadow.offsetX * 200}px ${s.shadow.offsetY * 200}px ${s.shadow.blur * 200}px ${s.shadow.color}`)
  if (s.extrude) for (let i = 1; i <= 4; i++) shadows.push(`${(Math.cos((s.extrude.angle * Math.PI) / 180) * i * 0.6).toFixed(1)}px ${(Math.sin((s.extrude.angle * Math.PI) / 180) * i * 0.6).toFixed(1)}px 0 ${s.extrude.color}`)
  if (s.texture) {
    css.backgroundImage = `repeating-linear-gradient(${s.texture.kind === 'checker' ? 45 : 0}deg, ${s.texture.colorA} 0 3px, ${s.texture.colorB} 3px 6px)`
    css.backgroundClip = 'text'
    css.WebkitBackgroundClip = 'text'
    css.color = 'transparent'
  }
  if (shadows.length) css.textShadow = shadows.join(', ')
  if (s.stroke?.enabled) css.WebkitTextStroke = `${Math.min(2, s.stroke.width * 12).toFixed(1)}px ${s.stroke.color}`
  if (s.background?.enabled) {
    css.backgroundColor = s.background.color
    css.padding = '0 4px'
    css.borderRadius = 3
  }
  if (s.bubble) {
    css.backgroundColor = s.bubble.fill
    css.padding = '0 6px'
    css.borderRadius = s.bubble.kind === 'speech' || s.bubble.kind === 'thought' ? 10 : 2
    css.border = s.bubble.strokeWidth > 0 ? `1px solid ${s.bubble.stroke}` : undefined
  }
  return css
}

/** TX-019 + TP-012/013: built-in looks and the user's saved styles. */
export function TextStylePresets({ clip }: { clip: TextClip }) {
  const styles = useTextStyles((s) => s.styles)
  const load = useTextStyles((s) => s.load)
  const save = useTextStyles((s) => s.save)
  const remove = useTextStyles((s) => s.remove)
  const [name, setName] = useState('')
  useEffect(() => void load(), [load])

  const apply = (label: string, style: TextStyle, wordStyle?: TextProps['wordStyle']) => {
    const r = editText(clip.id, `Apply style “${label}”`, once('style'), (t) => {
      applyTextStyle(t, style)
      if (wordStyle) t.wordStyle = { ...wordStyle }
    })
    if (!r.ok) toast(r.error, 'error')
  }

  const saveCurrent = async (kind: 'text' | 'caption') => {
    const t = clip.text
    const r = await save({
      id: createId('tstyle'),
      name: name.trim() || (kind === 'caption' ? 'My caption style' : 'My style'),
      kind,
      style: extractTextStyle(t),
      ...(kind === 'caption' && t.wordStyle ? { wordStyle: { ...t.wordStyle } } : {}),
      createdAt: Date.now()
    })
    if (r.ok) {
      toast(`Saved style “${name.trim() || 'My style'}”`, 'success')
      setName('')
    } else toast(r.error, 'error')
  }

  return (
    <div className="prop-section" data-testid="text-style-presets">
      <div className="prop-section__title">Styles</div>
      <div className="text-style-grid">
        {TEXT_STYLE_PRESETS.map((p) => (
          <button key={p.id} type="button" className="text-style-chip" data-testid={`text-style-${p.id}`} data-tooltip={p.label} aria-label={`Style ${p.label}`} onClick={() => apply(p.label, p.style)}>
            <span style={chipStyle(p.style)}>Aa</span>
          </button>
        ))}
      </div>
      {styles.length > 0 && (
        <>
          <div className="text-lib__sub">My styles</div>
          <div className="text-style-mine">
            {styles.map((s) => (
              <span key={s.id} className="text-style-mine__item">
                <button type="button" className="text-style-chip text-style-chip--wide" data-testid="my-text-style" data-tooltip={s.kind === 'caption' ? 'Caption style (look + word animation)' : 'Text style'} onClick={() => apply(s.name, s.style, s.wordStyle)}>
                  <span style={chipStyle(s.style)}>{s.name}</span>
                </button>
                <IconButton icon={<X size={11} />} label={`Delete style ${s.name}`} onClick={() => void remove(s.id)} />
              </span>
            ))}
          </div>
        </>
      )}
      <div className="text-lib__save">
        <input value={name} placeholder="Style name" onChange={(e) => setName(e.target.value)} aria-label="Style name" data-testid="text-style-name" onKeyDown={(e) => e.key === 'Enter' && void saveCurrent('text')} />
        <button type="button" className="btn" onClick={() => void saveCurrent('text')} data-testid="text-style-save" data-tooltip="Save this look (font, colours, outline, shadow, box) for any text">
          Save style
        </button>
        {clip.text.wordStyle && clip.text.wordStyle.animation !== 'none' && (
          <button type="button" className="btn" onClick={() => void saveCurrent('caption')} data-testid="caption-style-save" data-tooltip="Save this look with its word animation as a caption style">
            Save caption style
          </button>
        )}
      </div>
    </div>
  )
}

/** TX-013 gradient fill. */
export function GradientSection({ clip }: { clip: TextClip }) {
  const g = clip.text.gradient
  return (
    <div className="prop-section">
      <label className="prop-check">
        <input
          type="checkbox"
          checked={!!g}
          data-testid="text-gradient"
          onChange={(e) => editText(clip.id, e.target.checked ? 'Add gradient' : 'Remove gradient', once('grad'), (t) => void (t.gradient = e.target.checked ? { colors: [t.color, '#3b82f6'], angle: 0 } : null))}
        />
        Gradient fill
      </label>
      {g && (
        <div className="prop-grid">
          {g.colors.map((col, i) => (
            <ColorInput key={i} label={`Color ${i + 1}`} value={col} testId={`text-gradient-${i}`} onChange={(v) => editText(clip.id, 'Gradient color', `grad-${i}-${clip.id}`, (t) => t.gradient && (t.gradient.colors[i] = v))} />
          ))}
          <NumberField label="Angle" value={g.angle} suffix="°" precision={0} min={-180} max={360} onChange={(v, k) => editText(clip.id, 'Gradient angle', k, (t) => t.gradient && (t.gradient.angle = v))} />
          <span className="prop-row">
            {g.colors.length < 4 && <IconButton icon={<Plus size={12} />} label="Add gradient colour" onClick={() => editText(clip.id, 'Add gradient colour', once('gc'), (t) => t.gradient && t.gradient.colors.push(t.gradient.colors[t.gradient.colors.length - 1]))} />}
            {g.colors.length > 2 && <IconButton icon={<Trash2 size={12} />} label="Remove last gradient colour" onClick={() => editText(clip.id, 'Remove gradient colour', once('gc'), (t) => t.gradient && t.gradient.colors.pop())} />}
          </span>
        </div>
      )}
    </div>
  )
}

/** TX-015: more outlines outside the main one. */
export function ExtraStrokes({ clip }: { clip: TextClip }) {
  const list = clip.text.extraStrokes ?? []
  return (
    <div className="text-extra-strokes">
      {list.map((s, i) => (
        <div className="prop-grid" key={i} data-testid="text-extra-stroke">
          <ColorInput label={`Ring ${i + 2}`} value={s.color} onChange={(v) => editText(clip.id, 'Outline color', `xs-c-${i}-${clip.id}`, (t) => t.extraStrokes?.[i] && (t.extraStrokes[i].color = v))} />
          <span className="kf-field">
            <NumberField label="Width" value={s.width} displayScale={100} min={0} max={1} onChange={(v, k) => editText(clip.id, 'Outline width', k, (t) => t.extraStrokes?.[i] && (t.extraStrokes[i].width = v))} />
            <IconButton icon={<Trash2 size={12} />} label="Remove this outline" onClick={() => editText(clip.id, 'Remove outline', once('xs'), (t) => void t.extraStrokes?.splice(i, 1))} />
          </span>
        </div>
      ))}
      {list.length < 3 && (
        <button
          type="button"
          className="btn btn--small"
          data-testid="text-add-stroke"
          onClick={() =>
            editText(clip.id, 'Add outline', once('xs'), (t) => {
              t.extraStrokes = [...(t.extraStrokes ?? []), { color: list.length % 2 ? '#ffffff' : '#000000', width: 0.06 }]
              if (!t.stroke.enabled) t.stroke.enabled = true
            })
          }
        >
          <Plus size={12} /> Add outline
        </button>
      )}
    </div>
  )
}

/** TX-018 glow. */
export function GlowSection({ clip }: { clip: TextClip }) {
  const g = clip.text.glow
  return (
    <div className="prop-section">
      <label className="prop-check">
        <input type="checkbox" checked={!!g} data-testid="text-glow" onChange={(e) => editText(clip.id, e.target.checked ? 'Add glow' : 'Remove glow', once('glow'), (t) => void (t.glow = e.target.checked ? { color: '#22d3ee', radius: 0.35, strength: 0.9 } : null))} />
        Glow
      </label>
      {g && (
        <div className="prop-grid">
          <ColorInput label="Color" value={g.color} testId="text-glow-color" onChange={(v) => editText(clip.id, 'Glow color', `glow-c-${clip.id}`, (t) => t.glow && (t.glow.color = v))} />
          <NumberField label="Size" value={g.radius} displayScale={100} min={0} max={2} onChange={(v, k) => editText(clip.id, 'Glow size', k, (t) => t.glow && (t.glow.radius = v))} />
          <NumberField label="Strength" value={g.strength} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => editText(clip.id, 'Glow strength', k, (t) => t.glow && (t.glow.strength = v))} />
        </div>
      )}
    </div>
  )
}

/** TX-020 word art: pseudo-3D extrusion and texture fill. */
export function WordArtSection({ clip }: { clip: TextClip }) {
  const e = clip.text.extrude
  const tx = clip.text.texture
  return (
    <div className="prop-section" data-testid="text-wordart">
      <div className="prop-section__title">Word art</div>
      <label className="prop-check">
        <input type="checkbox" checked={!!e} data-testid="text-extrude" onChange={(ev) => editText(clip.id, ev.target.checked ? 'Add 3D depth' : 'Remove 3D depth', once('ext'), (t) => void (t.extrude = ev.target.checked ? { color: '#1d4ed8', depth: 0.15, angle: 45 } : null))} />
        3D depth
      </label>
      {e && (
        <div className="prop-grid">
          <ColorInput label="Color" value={e.color} testId="text-extrude-color" onChange={(v) => editText(clip.id, 'Depth color', `ext-c-${clip.id}`, (t) => t.extrude && (t.extrude.color = v))} />
          <NumberField label="Depth" value={e.depth} displayScale={100} min={0} max={1} onChange={(v, k) => editText(clip.id, 'Depth', k, (t) => t.extrude && (t.extrude.depth = v))} />
          <NumberField label="Angle" value={e.angle} suffix="°" min={-360} max={360} onChange={(v, k) => editText(clip.id, 'Depth angle', k, (t) => t.extrude && (t.extrude.angle = v))} />
        </div>
      )}
      <label className="num-field">
        <span className="num-field__label">Texture</span>
        <select
          value={tx?.kind ?? 'none'}
          aria-label="Texture fill"
          data-testid="text-texture"
          onChange={(ev) => {
            const kind = ev.target.value as TextTextureKind | 'none'
            editText(clip.id, kind === 'none' ? 'Remove texture' : 'Texture fill', once('tex'), (t) => void (t.texture = kind === 'none' ? null : { ...(t.texture ?? { colorA: '#ffffff', colorB: '#94a3b8', scale: 0.3 }), kind }))
          }}
        >
          <option value="none">None</option>
          {TEXTURE_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      {tx && (
        <div className="prop-grid">
          <ColorInput label="Color A" value={tx.colorA} onChange={(v) => editText(clip.id, 'Texture color', `tex-a-${clip.id}`, (t) => t.texture && (t.texture.colorA = v))} />
          <ColorInput label="Color B" value={tx.colorB} onChange={(v) => editText(clip.id, 'Texture color', `tex-b-${clip.id}`, (t) => t.texture && (t.texture.colorB = v))} />
          <NumberField label="Scale" value={tx.scale} displayScale={100} min={0.02} max={4} onChange={(v, k) => editText(clip.id, 'Texture scale', k, (t) => t.texture && (t.texture.scale = v))} />
        </div>
      )}
    </div>
  )
}

/** TX-021 bubbles and frames. */
export function BubbleSection({ clip }: { clip: TextClip }) {
  const b = clip.text.bubble
  return (
    <div className="prop-section">
      <div className="prop-section__title">Bubble</div>
      <select
        value={b?.kind ?? 'none'}
        aria-label="Bubble"
        data-testid="text-bubble"
        onChange={(e) => {
          const kind = e.target.value as TextBubbleKind | 'none'
          editText(clip.id, kind === 'none' ? 'Remove bubble' : 'Bubble', once('bub'), (t) => void (t.bubble = kind === 'none' ? null : { ...(t.bubble ?? defaultBubble(kind)), kind }))
        }}
      >
        <option value="none">None</option>
        {BUBBLE_KINDS.map((k) => (
          <option key={k.id} value={k.id}>
            {k.label}
          </option>
        ))}
      </select>
      {b && (
        <div className="prop-grid">
          <ColorInput label="Fill" value={b.fill} onChange={(v) => editText(clip.id, 'Bubble fill', `bub-f-${clip.id}`, (t) => t.bubble && (t.bubble.fill = v))} />
          <ColorInput label="Outline" value={b.stroke} onChange={(v) => editText(clip.id, 'Bubble outline', `bub-s-${clip.id}`, (t) => t.bubble && (t.bubble.stroke = v))} />
          <NumberField label="Outline" value={b.strokeWidth} displayScale={100} min={0} max={0.5} onChange={(v, k) => editText(clip.id, 'Bubble outline width', k, (t) => t.bubble && (t.bubble.strokeWidth = v))} />
          <NumberField label="Padding" value={b.padding} displayScale={100} min={0} max={3} onChange={(v, k) => editText(clip.id, 'Bubble padding', k, (t) => t.bubble && (t.bubble.padding = v))} />
          {(b.kind === 'speech' || b.kind === 'thought') && <NumberField label="Tail" value={b.tail} displayScale={100} precision={0} min={-1} max={1} onChange={(v, k) => editText(clip.id, 'Bubble tail', k, (t) => t.bubble && (t.bubble.tail = v))} />}
        </div>
      )}
    </div>
  )
}
