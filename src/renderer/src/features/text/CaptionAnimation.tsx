/**
 * "Caption animation" section for text clips: CapCut-style animated caption
 * presets (the spoken word highlights, pops, gets a box…), the animation's
 * colours, and the editable word timing list. On a captions/subtitle track the
 * style goes to every caption of the track (so a whole video's captions match).
 */
import { useRef } from 'react'
import { getTrack } from '@core/model/queries'
import { secondsToUs, usToSeconds } from '@core/model/time'
import { isSubtitleTrack } from '@core/text/subtitles'
import {
  CAPTION_STYLE_PRESETS,
  WORD_ANIMATIONS,
  applyCaptionStyle,
  applyCaptionStyleToTrack,
  defaultWordStyle,
  estimateWords,
  hasWordAnimation,
  setWordEnd,
  setWordStart,
  wordsForText,
  type CaptionStylePreset
} from '@core/text/words'
import type { Id, Project, TextClip, WordAnimation, WordStyle } from '@core/model/types'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { toggleKeyword } from '@core/text/captionTools'
import { DEFAULT_EMPHASIS_COLOR } from '@core/text/textLook'
import { useTextStyles } from './textStyles'
import { ColorInput } from '../../ui/ColorInput'

let seq = 0
const once = (prefix: string) => `${prefix}-${++seq}`

function editClip(id: Id, label: string, key: string, fn: (c: TextClip) => void) {
  editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c?.type === 'text') fn(c)
    },
    { mergeKey: key }
  )
}

/** Make sure an animated caption has timing to animate (estimated from its duration when missing). */
function ensureWords(c: TextClip) {
  if (hasWordAnimation(c.text) && !c.text.words?.length) c.text.words = estimateWords(c.text.content, 0, c.duration)
}

function PresetChip({ preset, active, onPick }: { preset: CaptionStylePreset; active: boolean; onPick(): void }) {
  const ws = preset.wordStyle
  const sample = ['Game', 'set', 'match']
  return (
    <button type="button" className={`caption-preset${active ? ' is-active' : ''}`} data-testid={`caption-style-${preset.id}`} onClick={onPick} aria-pressed={active}>
      <span className="caption-preset__sample" aria-hidden>
        {sample.map((w, i) => {
          const hot = i === 1
          const style: React.CSSProperties = {
            fontWeight: preset.text.fontWeight ?? 700,
            textTransform: preset.text.uppercase ? 'uppercase' : 'none',
            color: hot && ws.animation !== 'box' ? ws.color : i > 1 && ws.animation === 'reveal' ? 'transparent' : '#fff',
            background: hot && ws.animation === 'box' ? ws.boxColor : undefined,
            transform: hot && (ws.animation === 'pop' || ws.animation === 'box') ? 'scale(1.15)' : hot && ws.animation === 'bounce' ? 'translateY(-3px)' : undefined,
            display: ws.animation === 'single' && !hot ? 'none' : undefined
          }
          return (
            <span key={w} className="caption-preset__word" style={style}>
              {w}
            </span>
          )
        })}
      </span>
      <span className="caption-preset__label">{preset.label}</span>
    </button>
  )
}

function WordTiming({ clip }: { clip: TextClip }) {
  const words = wordsForText(clip.text, clip.duration)
  const playhead = useEditor((s) => s.playhead)
  const local = playhead - clip.start
  const dur = usToSeconds(clip.duration)
  const set = (i: number, which: 'start' | 'end', seconds: number, key: string) =>
    editClip(clip.id, 'Word timing', key, (c) => {
      // Edit the aligned list (estimated words become real timing on first edit).
      const list = wordsForText(c.text, c.duration).map((w) => ({ ...w }))
      if (which === 'start') setWordStart(list, i, secondsToUs(seconds))
      else setWordEnd(list, i, secondsToUs(seconds), c.duration)
      c.text.words = list
    })
  return (
    <div className="caption-words" data-testid="caption-words">
      <div className="caption-words__head">
        <span>Word timing (seconds into the caption)</span>
        <button type="button" className="caption-link" data-testid="caption-words-spread" onClick={() => editClip(clip.id, 'Spread word timing', once('spread'), (c) => void (c.text.words = estimateWords(c.text.content, 0, c.duration)))}>
          Spread evenly
        </button>
      </div>
      {words.map((w, i) => (
        <div key={i} className={`caption-word${local >= w.start && local < w.end ? ' is-current' : ''}`} data-testid="caption-word" data-start={w.start} data-end={w.end}>
          <button type="button" className="caption-word__text" title="Jump to this word" onClick={() => editorStore.getState().setPlayhead(clip.start + w.start)}>
            {w.text}
          </button>
          <NumberField label="In" value={usToSeconds(w.start)} precision={2} step={0.01} min={0} max={dur} onChange={(v, k) => set(i, 'start', v, k)} />
          <NumberField label="Out" value={usToSeconds(w.end)} precision={2} step={0.01} min={0} max={dur} onChange={(v, k) => set(i, 'end', v, k)} />
        </div>
      ))}
    </div>
  )
}

/** TX-044: click a word to keep it in the highlight colour for the whole caption. */
function KeywordWords({ clip }: { clip: TextClip }) {
  const words = wordsForText(clip.text, clip.duration)
  const color = clip.text.emphasisColor ?? DEFAULT_EMPHASIS_COLOR
  if (!words.length || words.length > 60) return null
  return (
    <div className="caption-keywords" data-testid="caption-keywords">
      <div className="caption-words__head">
        <span>Highlighted words (click to toggle)</span>
        <input type="color" aria-label="Highlight colour" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#ffd43b'} onChange={(e) => editClip(clip.id, 'Highlight colour', `emph-c-${clip.id}`, (c) => void (c.text.emphasisColor = e.target.value))} />
      </div>
      <div className="caption-keywords__list">
        {words.map((w, i) => (
          <button
            key={i}
            type="button"
            className={`caption-keyword${w.emphasis ? ' is-on' : ''}`}
            aria-pressed={!!w.emphasis}
            data-testid="keyword-word"
            style={w.emphasis ? { color } : undefined}
            onClick={() => {
              const r = editorStore.getState().apply(w.emphasis ? 'Remove highlight' : 'Highlight word', (p) => toggleKeyword(p, clip.id, i))
              if (!r.ok) toast(r.error, 'error')
            }}
          >
            {w.text}
          </button>
        ))}
      </div>
    </div>
  )
}

export function CaptionAnimationSection({ clip, project }: { clip: TextClip; project: Project }) {
  const savedStyles = useTextStyles((s) => s.styles)
  const onCaptionTrack = isSubtitleTrack(getTrack(project, clip.trackId))
  const ws: WordStyle = clip.text.wordStyle ?? defaultWordStyle('none')
  const animated = ws.animation !== 'none'
  const colorKey = useRef(once('wcolor'))

  const applyPreset = (preset: CaptionStylePreset) => {
    const r = editorStore.getState().apply(`Caption style: ${preset.label}`, (p) => {
      if (onCaptionTrack) return applyCaptionStyleToTrack(p, clip.trackId, { preset })
      const c = p.clips[clip.id]
      if (c?.type !== 'text') return 0
      applyCaptionStyle(c.text, preset)
      ensureWords(c)
      return 1
    })
    if (!r.ok) toast(r.error, 'error')
    else if (onCaptionTrack && r.value > 1) toast(`Styled all ${r.value} captions`, 'success')
  }
  const setStyle = (label: string, key: string, patch: Partial<WordStyle>) => {
    const next = { ...ws, ...patch }
    editorStore.getState().apply(
      label,
      (p) => {
        if (onCaptionTrack) return void applyCaptionStyleToTrack(p, clip.trackId, { wordStyle: next })
        const c = p.clips[clip.id]
        if (c?.type !== 'text') return
        c.text.wordStyle = next
        ensureWords(c)
      },
      { mergeKey: key }
    )
  }
  const activePreset = CAPTION_STYLE_PRESETS.find((p) => p.wordStyle.animation === ws.animation && p.wordStyle.color.toLowerCase() === ws.color.toLowerCase())

  return (
    <div className="prop-section" data-testid="caption-anim" data-animation={ws.animation}>
      <div className="prop-section__title">Caption animation</div>
      <div className="caption-presets">
        {CAPTION_STYLE_PRESETS.map((p) => (
          <PresetChip key={p.id} preset={p} active={activePreset?.id === p.id} onPick={() => applyPreset(p)} />
        ))}
        {savedStyles
          .filter((s) => s.kind === 'caption' && s.wordStyle)
          .map((s) => {
            const preset: CaptionStylePreset = { id: s.id, label: s.name, text: s.style, wordStyle: s.wordStyle! }
            return <PresetChip key={s.id} preset={preset} active={false} onPick={() => applyPreset(preset)} />
          })}
      </div>
      <div className="prop-grid caption-anim-grid">
        <label className="num-field">
          <span className="num-field__label">Word</span>
          <select value={ws.animation} aria-label="Word animation" data-testid="caption-anim-type" onChange={(e) => setStyle('Word animation', once('wanim'), { animation: e.target.value as WordAnimation })}>
            {WORD_ANIMATIONS.map((a) => (
              <option key={a.id} value={a.id} title={a.hint}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        {animated && ws.animation !== 'single' && ws.animation !== 'box' && (
          <label className="num-field">
            <span className="num-field__label">Color</span>
            <ColorInput aria-label="Spoken word color" value={/^#[0-9a-f]{6}$/i.test(ws.color) ? ws.color : '#ffd43b'} onFocus={() => (colorKey.current = once('wcolor'))} onChange={(v: string) => setStyle('Spoken word color', colorKey.current, { color: v })} />
          </label>
        )}
        {ws.animation === 'box' && (
          <label className="num-field">
            <span className="num-field__label">Box</span>
            <ColorInput aria-label="Word box color" value={/^#[0-9a-f]{6}$/i.test(ws.boxColor) ? ws.boxColor : '#d946ef'} onFocus={() => (colorKey.current = once('wbox'))} onChange={(v: string) => setStyle('Word box color', colorKey.current, { boxColor: v })} />
          </label>
        )}
        {(ws.animation === 'pop' || ws.animation === 'box') && <NumberField label="Pop" value={ws.scale} displayScale={100} suffix="%" min={1} max={2} onChange={(v, k) => setStyle('Pop size', k, { scale: v })} />}
      </div>
      {onCaptionTrack && <p className="caption-hint">Changes here apply to every caption on this track.</p>}
      {animated && <WordTiming clip={clip} />}
      <KeywordWords clip={clip} />
    </div>
  )
}
