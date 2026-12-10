/**
 * TX-023: style part of a text. Shown under the text box while some text is
 * selected in it: colour, weight, italic, underline, size and font for just the
 * selected characters (style runs, core/text/runs.ts). One undo step each.
 */
import { Bold, Eraser, Italic, Underline } from 'lucide-react'
import { clearRunStyle, runStyleOver, setRunStyle, textRuns, type RunStyleKey } from '@core/text/runs'
import type { Id, TextClip, TextProps } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'
import { ColorInput } from '../../ui/ColorInput'
import { NumberField } from '../../ui/NumberField'
import { FontPicker } from './FontPicker'

let seq = 0
const once = (prefix: string) => `${prefix}-${++seq}`

function editRuns(id: Id, label: string, key: string, fn: (t: TextProps) => TextProps['runs']) {
  const r = editorStore.getState().apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c?.type !== 'text') return
      const runs = fn(c.text)
      if (runs?.length) c.text.runs = runs
      else delete c.text.runs
    },
    { mergeKey: key }
  )
  if (!r.ok) toast(r.error, 'error')
}

export function RunStyleBar({ clip, sel, fonts }: { clip: TextClip; sel: [number, number]; fonts: string[] }) {
  const t = clip.text
  const len = t.content.length
  const a = Math.max(0, Math.min(len, Math.min(sel[0], sel[1])))
  const b = Math.max(0, Math.min(len, Math.max(sel[0], sel[1])))
  const hasRuns = textRuns(t).length > 0
  if (b <= a) {
    return hasRuns ? (
      <div className="text-runs__hint" data-testid="text-runs-hint">
        Parts of this text have their own style. Select text to change it.
        <button type="button" className="btn btn--small" data-testid="text-runs-clear-all" onClick={() => editRuns(clip.id, 'Clear text styling', once('runs'), (tp) => clearRunStyle(tp, 0, tp.content.length))}>
          Clear all
        </button>
      </div>
    ) : null
  }
  const over = (k: RunStyleKey) => runStyleOver(t, a, b, k)
  const set = (label: string, patch: Partial<Record<RunStyleKey, unknown>>, key = once('runs')) => editRuns(clip.id, label, key, (tp) => setRunStyle(tp, a, b, patch))
  const weight = (over('fontWeight') as number | undefined) ?? t.fontWeight
  const italic = (over('italic') as boolean | undefined) ?? t.italic
  const underline = (over('underline') as boolean | undefined) ?? t.underline
  const color = (over('color') as string | undefined) ?? t.color
  const scale = (over('scale') as number | undefined) ?? 1
  const family = (over('fontFamily') as string | undefined) ?? t.fontFamily
  return (
    <div className="text-runs" data-testid="text-runs">
      <div className="text-runs__title">
        Selection “{t.content.slice(a, b).slice(0, 24)}
        {b - a > 24 ? '…' : ''}”
      </div>
      <div className="text-runs__row">
        <label className="num-field">
          <span className="num-field__label">Color</span>
          <ColorInput value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#ffffff'} onChange={(v: string) => set('Selection color', { color: v }, `runs-color-${clip.id}-${a}-${b}`)} aria-label="Selection color" data-testid="text-run-color" />
        </label>
        <IconButton icon={<Bold size={14} />} label="Bold selection" active={weight >= 700} onClick={() => set('Bold selection', { fontWeight: weight >= 700 ? 400 : 800 })} />
        <IconButton icon={<Italic size={14} />} label="Italic selection" active={italic} onClick={() => set('Italic selection', { italic: !italic })} />
        <IconButton icon={<Underline size={14} />} label="Underline selection" active={underline} onClick={() => set('Underline selection', { underline: !underline })} />
        <NumberField label="Size" value={scale} displayScale={100} suffix="%" min={0.25} max={4} onChange={(v, k) => set('Selection size', { scale: Math.abs(v - 1) < 1e-6 ? undefined : v }, k)} />
        <IconButton icon={<Eraser size={14} />} label="Clear selection styling" onClick={() => editRuns(clip.id, 'Clear selection styling', once('runs'), (tp) => clearRunStyle(tp, a, b))} />
      </div>
      <FontPicker value={family} fonts={fonts.includes(family) ? fonts : [family, ...fonts]} onChange={(f) => set('Selection font', { fontFamily: f === t.fontFamily ? undefined : f })} />
    </div>
  )
}
