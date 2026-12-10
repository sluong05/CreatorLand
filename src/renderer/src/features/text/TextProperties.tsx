/**
 * Right-panel sections for text and shape clips: content, font, styling,
 * outline, background box, shadow, shape fill/stroke, in/out animations and
 * subtitle-track helpers. All edits go through the store (undoable; a scrub or
 * typing burst merges into one undo step).
 */
import { useEffect, useRef, useState } from 'react'
import { AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, Italic, Underline } from 'lucide-react'
import { secondsToUs, usToSeconds } from '@core/model/time'
import { getTrack } from '@core/model/queries'
import { applySubtitleStyleToTrack, isSubtitleTrack } from '@core/text/subtitles'
import { setTextContent } from '@core/text/words'
import type { AnimationPreset, ClipAnimation, Id, Project, ShapeClip, ShapeKind, TextClip, TextProps, VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { IconButton } from '../../ui/IconButton'
import { useFonts } from './fonts'
import { BUNDLED_FONTS, BUNDLED_FONT_LICENSES_URL } from './bundledFonts'
import { CaptionAnimationSection } from './CaptionAnimation'
import { FontPicker } from './FontPicker'
import { BubbleSection, ExtraStrokes, GlowSection, GradientSection, TextColorField, TextStylePresets, WordArtSection } from './TextLooks'
import { RunStyleBar } from './RunStyleBar'
import { MissingFontNotice } from './MissingFonts'
import { SpeechLinkBadge } from './SpeechLink'
import { importFonts } from './userFonts'
import { textCaseOf } from '@core/text/layout'
import type { TextCase } from '@core/model/types'
import { AnimatedField } from '../keyframes/AnimatedField'
import { CHAR_PRESETS, isCharPreset } from '@core/text/charAnim'
import './text.css'
import { ApplyToAllButton } from '../attributes/ApplyToAllButton'
import { ColorInput } from '../../ui/ColorInput'
import { fontsWithBrandFirst, setDefaultTextStyle, textStyleOf } from '@core/library/userLibrary'
import { useUserLibrary } from '../../state/userLibrary'
import { GroupResetButton } from '../properties/GroupResetButton'
import { PresetPicker } from '../properties/PresetPicker'
import { PropSection } from '../properties/propTabs'
import { AnimationGallery } from '../keyframes/AnimationGallery'

let seq = 0
const once = (prefix: string) => `${prefix}-${++seq}`

function edit<T extends VisualClip>(id: Id, label: string, key: string, fn: (c: T) => void) {
  editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c) fn(c as T)
    },
    { mergeKey: key }
  )
}

const editText = (id: Id, label: string, key: string, fn: (t: TextProps, c: TextClip) => void) => edit<TextClip>(id, label, key, (c) => c.type === 'text' && fn(c.text, c))

function Color({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  return (
    <label className="num-field">
      <span className="num-field__label">{label}</span>
      <ColorInput value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={(v: string) => onChange(v)} aria-label={label} />
    </label>
  )
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange(v: boolean): void; testId?: string }) {
  return (
    <label className="prop-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  )
}

/** CapCut-style "Curve": bend the text along an arc (-100 … 100). */
function CurveSection({ clip }: { clip: TextClip }) {
  const curve = clip.text.curve ?? 0
  const slideKey = useRef('')
  const setCurve = (v: number, key: string) => editText(clip.id, 'Curve text', key, (tp) => void (tp.curve = Math.abs(v) < 0.005 ? 0 : Math.max(-1, Math.min(1, v))))
  return (
    <div className="prop-section">
      <div className="prop-section__title">Curve</div>
      <div className="text-curve">
        <input
          type="range"
          className="text-curve__slider"
          aria-label="Text curve"
          data-testid="text-curve-slider"
          min={-100}
          max={100}
          step={1}
          value={Math.round(curve * 100)}
          onPointerDown={() => (slideKey.current = once('curve'))}
          onDoubleClick={() => setCurve(0, once('curve'))}
          onChange={(e) => setCurve(Number(e.target.value) / 100, slideKey.current || once('curve'))}
        />
        <NumberField label="Curve" value={curve} displayScale={100} precision={0} min={-1} max={1} onChange={setCurve} />
      </div>
    </div>
  )
}

const WEIGHTS: [number, string][] = [
  [100, 'Thin'],
  [200, 'Extra light'],
  [300, 'Light'],
  [400, 'Regular'],
  [500, 'Medium'],
  [600, 'Semibold'],
  [700, 'Bold'],
  [800, 'Extra bold'],
  [900, 'Black']
]

/** Bundled fonts by style group, for the font picker. */
const bundledGroups = (() => {
  const groups = new Map<string, string[]>()
  for (const f of BUNDLED_FONTS) groups.set(f.group, [...(groups.get(f.group) ?? []), f.family])
  return [...groups].map(([g, fonts]) => ({ label: `CreatorLand: ${g}`, fonts }))
})()

function TextStyleSection({ clip, project }: { clip: TextClip; project: Project }) {
  const t = clip.text
  const H = project.settings.height
  const fonts = useFonts()
  const fontList = fonts.includes(t.fontFamily) ? fonts : [t.fontFamily, ...fonts]
  const brandFonts = fontsWithBrandFirst(fonts, useUserLibrary((s) => s.lib.brand.fonts)).brand
  const set = (label: string, fn: (t: TextProps) => void) => (_v: unknown, key: string) => editText(clip.id, label, key, fn)
  const [sel, setSel] = useState<[number, number]>([0, 0])
  // Native 'select' / 'selectionchange' too: React's onSelect misses some programmatic and keyboard selections.
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const upd = () => setSel([el.selectionStart, el.selectionEnd])
    el.addEventListener('select', upd)
    el.addEventListener('selectionchange', upd)
    return () => {
      el.removeEventListener('select', upd)
      el.removeEventListener('selectionchange', upd)
    }
  }, [clip.id])
  return (
    <>
      <div className="prop-section">
        <div className="prop-title-row">
          <span className="prop-section__title">Text</span>
          <button
            type="button"
            className="btn btn--small"
            data-testid="text-set-default"
            data-tooltip="Use this font, size, colour and outline for new “Default text” clips"
            onClick={() => {
              useUserLibrary.getState().update((l) => setDefaultTextStyle(l, textStyleOf(t)))
              toast('New “Default text” clips will use this style')
            }}
          >
            Set as default
          </button>
          <GroupResetButton clipId={clip.id} group="textStyle" />
          <ApplyToAllButton clipId={clip.id} group="textStyle" />
        </div>
        <textarea
          className="prop-textarea"
          value={t.content}
          rows={3}
          data-testid="text-content"
          spellCheck
          ref={areaRef}
          onSelect={(e) => setSel([e.currentTarget.selectionStart, e.currentTarget.selectionEnd])}
          onKeyUp={(e) => setSel([e.currentTarget.selectionStart, e.currentTarget.selectionEnd])}
          onMouseUp={(e) => setSel([e.currentTarget.selectionStart, e.currentTarget.selectionEnd])}
          onChange={(e) =>
            editText(clip.id, 'Edit text', `text-${clip.id}`, (tp, c) => {
              setTextContent(c, e.target.value)
              c.name = e.target.value.slice(0, 40) || 'Text'
            })
          }
        />
        <RunStyleBar clip={clip} sel={sel} fonts={fontList} />
        <SpeechLinkBadge clip={clip} />
        <MissingFontNotice clip={clip} />
        <div className="text-font-row">
          <FontPicker value={t.fontFamily} fonts={fontList} brand={brandFonts} groups={bundledGroups} license={BUNDLED_FONT_LICENSES_URL} onChange={(f) => editText(clip.id, 'Font', once('font'), (tp) => void (tp.fontFamily = f))} />
          <button
            type="button"
            className="btn btn--small"
            data-testid="text-import-font"
            data-tooltip="Add .ttf or .otf font files (copied into the CreatorLand library)"
            onClick={async () => {
              const r = await importFonts()
              if (!r) return
              if (!r.ok) return toast(r.error, 'error')
              const fam = r.families[0]
              if (fam) editText(clip.id, 'Font', once('font'), (tp) => void (tp.fontFamily = fam))
              toast(`Imported ${r.families.join(', ')}`, 'success')
            }}
          >
            Import…
          </button>
        </div>
        <div className="prop-grid">
          <AnimatedField clip={clip} path="text.fontSize" label="Size" undoLabel="Font size" displayScale={H} precision={0} min={0.002} max={2} />
          <label className="num-field">
            <span className="num-field__label">Weight</span>
            <select value={t.fontWeight} aria-label="Font weight" onChange={(e) => editText(clip.id, 'Font weight', once('w'), (tp) => void (tp.fontWeight = Number(e.target.value)))}>
              {WEIGHTS.map(([w, n]) => (
                <option key={w} value={w}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <TextColorField clip={clip} path="text.color" label="Text color" testId="text-color" />
          <NumberField label="Opacity" value={clip.visual.opacity} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => edit(clip.id, 'Opacity', k, (c) => void (c.visual.opacity = v))} />
          <AnimatedField clip={clip} path="text.letterSpacing" label="Letters" undoLabel="Letter spacing" displayScale={100} precision={0} step={1} min={-0.5} max={2} />
          <AnimatedField clip={clip} path="text.lineHeight" label="Lines" undoLabel="Line spacing" precision={2} step={0.05} min={0.5} max={4} displayScale={1} />
          <NumberField label="Wrap" value={t.wrapWidth ?? 0} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => set('Wrap width', (tp) => void (tp.wrapWidth = v))(v, k)} />
        </div>
        <div className="prop-row">
          <IconButton icon={<Italic size={14} />} label="Italic" active={t.italic} onClick={() => editText(clip.id, 'Italic', once('i'), (tp) => void (tp.italic = !t.italic))} />
          <IconButton icon={<Underline size={14} />} label="Underline" active={t.underline} onClick={() => editText(clip.id, 'Underline', once('u'), (tp) => void (tp.underline = !t.underline))} />
          <select
            className="text-case-select"
            value={textCaseOf(t)}
            aria-label="Letter case"
            data-testid="text-case"
            onChange={(e) =>
              editText(clip.id, 'Letter case', once('case'), (tp) => {
                tp.textCase = e.target.value as TextCase
                delete tp.uppercase
              })
            }
          >
            <option value="none">Aa As typed</option>
            <option value="upper">AA Upper</option>
            <option value="lower">aa Lower</option>
            <option value="title">Aa Title</option>
          </select>
          <IconButton icon={<ArrowDownToLine size={14} />} label="Vertical text" active={t.direction === 'vertical'} onClick={() => editText(clip.id, 'Vertical text', once('dir'), (tp) => void (tp.direction = t.direction === 'vertical' ? 'horizontal' : 'vertical'))} />
          <span className="prop-row__gap" />
          {(
            [
              ['left', <AlignLeft size={14} key="l" />],
              ['center', <AlignCenter size={14} key="c" />],
              ['right', <AlignRight size={14} key="r" />]
            ] as const
          ).map(([a, icon]) => (
            <IconButton key={a} icon={icon} label={`Align ${a}`} active={t.align === a} onClick={() => editText(clip.id, 'Text alignment', once('align'), (tp) => void (tp.align = a))} />
          ))}
        </div>
      </div>

      <TextStylePresets clip={clip} />

      <CurveSection clip={clip} />

      <div className="prop-section">
        <Check label="Outline" checked={t.stroke.enabled} testId="text-outline" onChange={(v) => editText(clip.id, v ? 'Add outline' : 'Remove outline', once('stroke'), (tp) => void (tp.stroke.enabled = v))} />
        {t.stroke.enabled && (
          <div className="prop-grid">
            <TextColorField clip={clip} path="text.stroke.color" label="Outline color" />
            <AnimatedField clip={clip} path="text.stroke.width" label="Width" undoLabel="Outline width" displayScale={100} min={0} max={1} />
          </div>
        )}
        {t.stroke.enabled && <ExtraStrokes clip={clip} />}
      </div>

      <div className="prop-section">
        <Check label="Background box" checked={t.background.enabled} testId="text-background" onChange={(v) => editText(clip.id, v ? 'Add background' : 'Remove background', once('bg'), (tp) => void (tp.background.enabled = v))} />
        {t.background.enabled && (
          <div className="prop-grid">
            <Color label="Color" value={t.background.color} onChange={(v) => editText(clip.id, 'Background color', `bg-c-${clip.id}`, (tp) => void (tp.background.color = v))} />
            <AnimatedField clip={clip} path="text.background.opacity" label="Opacity" undoLabel="Background opacity" displayScale={100} suffix="%" min={0} max={1} />
            <NumberField label="Padding" value={t.background.padding} displayScale={100} min={0} max={3} onChange={(v, k) => set('Background padding', (tp) => void (tp.background.padding = v))(v, k)} />
            <NumberField label="Rounded" value={t.background.radius} displayScale={100} min={0} max={3} onChange={(v, k) => set('Background corners', (tp) => void (tp.background.radius = v))(v, k)} />
          </div>
        )}
      </div>

      <div className="prop-section">
        <Check label="Shadow" checked={t.shadow.enabled} testId="text-shadow" onChange={(v) => editText(clip.id, v ? 'Add shadow' : 'Remove shadow', once('sh'), (tp) => void (tp.shadow.enabled = v))} />
        {t.shadow.enabled && (
          <div className="prop-grid">
            <Color label="Color" value={t.shadow.color} onChange={(v) => editText(clip.id, 'Shadow color', `sh-c-${clip.id}`, (tp) => void (tp.shadow.color = v))} />
            <NumberField label="Opacity" value={t.shadow.opacity} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => set('Shadow opacity', (tp) => void (tp.shadow.opacity = v))(v, k)} />
            <NumberField label="Blur" value={t.shadow.blur} displayScale={H} min={0} max={0.2} onChange={(v, k) => set('Shadow blur', (tp) => void (tp.shadow.blur = v))(v, k)} />
            <NumberField label="Offset X" value={t.shadow.offsetX} displayScale={H} min={-0.2} max={0.2} onChange={(v, k) => set('Shadow offset', (tp) => void (tp.shadow.offsetX = v))(v, k)} />
            <NumberField label="Offset Y" value={t.shadow.offsetY} displayScale={H} min={-0.2} max={0.2} onChange={(v, k) => set('Shadow offset', (tp) => void (tp.shadow.offsetY = v))(v, k)} />
          </div>
        )}
      </div>

      <GradientSection clip={clip} />
      <GlowSection clip={clip} />
      <WordArtSection clip={clip} />
      <BubbleSection clip={clip} />
    </>
  )
}

const SHAPE_KINDS: [ShapeKind, string][] = [
  ['rectangle', 'Rectangle'],
  ['ellipse', 'Ellipse'],
  ['triangle', 'Triangle'],
  ['star', 'Star'],
  ['arrow', 'Arrow'],
  ['line', 'Line']
]

function ShapeSection({ clip, project }: { clip: ShapeClip; project: Project }) {
  const s = clip.shape
  const H = project.settings.height
  const editShape = (label: string, key: string, fn: (c: ShapeClip) => void) => edit<ShapeClip>(clip.id, label, key, (c) => c.type === 'shape' && fn(c))
  return (
    <div className="prop-section">
      <div className="prop-section__title">Shape</div>
      <select value={s.kind} aria-label="Shape kind" onChange={(e) => editShape('Shape kind', once('kind'), (c) => void (c.shape.kind = e.target.value as ShapeKind))}>
        {SHAPE_KINDS.map(([k, n]) => (
          <option key={k} value={k}>
            {n}
          </option>
        ))}
      </select>
      <div className="prop-grid">
        <Check label="Fill" checked={s.fill !== null} onChange={(v) => editShape(v ? 'Add fill' : 'Remove fill', once('fill'), (c) => void (c.shape.fill = v ? '#3b82f6' : null))} />
        {s.fill !== null ? <Color label="Color" value={s.fill} onChange={(v) => editShape('Fill color', `fill-${clip.id}`, (c) => void (c.shape.fill = v))} /> : <span />}
        <Check label="Outline" checked={s.stroke.enabled} onChange={(v) => editShape(v ? 'Add outline' : 'Remove outline', once('st'), (c) => void (c.shape.stroke.enabled = v))} />
        {s.stroke.enabled ? <Color label="Color" value={s.stroke.color} onChange={(v) => editShape('Outline color', `stc-${clip.id}`, (c) => void (c.shape.stroke.color = v))} /> : <span />}
        {s.stroke.enabled && <NumberField label="Width" value={s.stroke.width} displayScale={H} min={0} max={0.2} onChange={(v, k) => editShape('Outline width', k, (c) => void (c.shape.stroke.width = v))} />}
        {s.kind === 'rectangle' && <NumberField label="Corners" value={s.cornerRadius} displayScale={100} min={0} max={0.5} onChange={(v, k) => editShape('Corner radius', k, (c) => void (c.shape.cornerRadius = v))} />}
        <NumberField label="Opacity" value={clip.visual.opacity} displayScale={100} suffix="%" min={0} max={1} onChange={(v, k) => edit(clip.id, 'Opacity', k, (c) => void (c.visual.opacity = v))} />
      </div>
    </div>
  )
}

const IN_PRESETS: [AnimationPreset, string][] = [
  ['none', 'None'],
  ['fade', 'Fade in'],
  ['pop', 'Pop'],
  ['rise', 'Rise'],
  ['typewriter', 'Typewriter'],
  ['slide-left', 'Slide from right'],
  ['slide-right', 'Slide from left'],
  ['slide-up', 'Slide from bottom'],
  ['slide-down', 'Slide from top'],
  ['zoom-in', 'Zoom in'],
  ['zoom-out', 'Zoom out']
]
const OUT_PRESETS: [AnimationPreset, string][] = [
  ['none', 'None'],
  ['fade', 'Fade out'],
  ['pop', 'Pop'],
  ['rise', 'Rise'],
  ['typewriter', 'Typewriter (erase)'],
  ['slide-left', 'Slide to left'],
  ['slide-right', 'Slide to right'],
  ['slide-up', 'Slide up'],
  ['slide-down', 'Slide down'],
  ['zoom-in', 'Zoom in'],
  ['zoom-out', 'Zoom out']
]

function AnimationRow({ clip, which }: { clip: TextClip | ShapeClip; which: 'animationIn' | 'animationOut' }) {
  const a = clip.visual[which]
  const chars: [AnimationPreset, string][] = clip.type === 'text' ? CHAR_PRESETS.map((c) => [c.id, which === 'animationIn' ? c.inLabel : c.outLabel]) : []
  const presets = [...(which === 'animationIn' ? IN_PRESETS : OUT_PRESETS).filter(([p]) => (p !== 'typewriter' && !isCharPreset(p)) || clip.type === 'text'), ...chars]
  const setAnim = (label: string, key: string, next: ClipAnimation | null) => edit(clip.id, label, key, (c) => void (c.visual[which] = next))
  const maxSeconds = usToSeconds(clip.duration)
  return (
    <div className="prop-grid">
      <label className="num-field">
        <span className="num-field__label">{which === 'animationIn' ? 'In' : 'Out'}</span>
        <select
          value={a?.preset ?? 'none'}
          aria-label={which === 'animationIn' ? 'Animation in' : 'Animation out'}
          data-testid={which === 'animationIn' ? 'anim-in' : 'anim-out'}
          onChange={(e) => {
            const preset = e.target.value as AnimationPreset
            setAnim('Text animation', once('anim'), preset === 'none' ? null : { preset, duration: a?.duration ?? secondsToUs(Math.min(0.5, maxSeconds / 2)) })
          }}
        >
          {presets.map(([p, n]) => (
            <option key={p} value={p}>
              {n}
            </option>
          ))}
        </select>
      </label>
      {a && <NumberField label="Seconds" value={usToSeconds(a.duration)} precision={2} step={0.05} min={0.05} max={maxSeconds} onChange={(v, k) => setAnim('Animation duration', k, { ...a, duration: secondsToUs(v) })} />}
    </div>
  )
}

function SubtitleTools({ clip, project }: { clip: TextClip; project: Project }) {
  if (!isSubtitleTrack(getTrack(project, clip.trackId))) return null
  return (
    <div className="prop-section">
      <div className="prop-section__title">Subtitle</div>
      <button
        type="button"
        className="btn"
        onClick={() => {
          const r = editorStore.getState().apply('Apply style to all subtitles', (p) => applySubtitleStyleToTrack(p, clip.id))
          if (r.ok) toast(`Styled ${r.value} other subtitles`, 'success')
          else toast(r.error, 'error')
        }}
      >
        Apply this style to all subtitles
      </button>
    </div>
  )
}

/** Sections shown in the properties panel for a text or shape clip (after Transform). */
export function TextProperties({ clip, project }: { clip: VisualClip; project: Project }) {
  if (clip.type !== 'text' && clip.type !== 'shape') return null
  return (
    <>
      {clip.type === 'text' ? (
        <PropSection id="textStyle">
          <TextStyleSection clip={clip} project={project} />
        </PropSection>
      ) : (
        <PropSection id="shape">
          <ShapeSection clip={clip} project={project} />
        </PropSection>
      )}
      <PropSection id="textAnim">
      <div className="prop-section">
        <div className="prop-title-row">
          <span className="prop-section__title">Animation</span>
          <PresetPicker clipId={clip.id} kind="animation" />
          <GroupResetButton clipId={clip.id} group="animation" />
          <ApplyToAllButton clipId={clip.id} group="animation" />
        </div>
        <AnimationRow clip={clip} which="animationIn" />
        <AnimationRow clip={clip} which="animationOut" />
        <AnimationGallery clip={clip} />
      </div>
      </PropSection>
      <PropSection id="captions">
        {clip.type === 'text' && <CaptionAnimationSection clip={clip} project={project} />}
        {clip.type === 'text' && <SubtitleTools clip={clip} project={project} />}
      </PropSection>
    </>
  )
}
