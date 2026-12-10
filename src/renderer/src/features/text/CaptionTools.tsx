/**
 * Caption tools for the subtitle editor (Text tab): find & replace across
 * captions/text, re-split a caption track to a new caption length, batch
 * select/delete, and the split/merge edits the cue list uses. Every change is
 * one undo step and keeps word timing (core/text/captionEdit.ts).
 */
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Replace, Search } from 'lucide-react'
import { CAPTION_LENGTHS } from '@core/ai/captions'
import { findInText, mergeCaptions, replaceInText, resplitCaptionTrackPreset, splitCaptionAtWord, wordIndexAtCaret } from '@core/text/captionEdit'
import { clipsOnTrack } from '@core/model/queries'
import type { Id, Project, TextClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'

const st = () => editorStore.getState()

/** Split a cue at the textarea caret (Enter). */
export function splitCueAtCaret(clip: TextClip, caret: number): void {
  const idx = wordIndexAtCaret(clip.text.content, caret)
  const r = st().apply('Split caption', (p) => splitCaptionAtWord(p, clip.id, idx))
  if (r.ok) st().select([r.value[1]])
  else toast(r.error, 'error')
}

/** Merge a cue with the next one on its track. */
export function mergeWithNext(p: Project, clip: TextClip): void {
  const list = clipsOnTrack(p, clip.trackId)
  const next = list[list.findIndex((c) => c.id === clip.id) + 1]
  if (!next || next.type !== 'text') return toast('There is no caption after this one', 'info')
  const r = st().apply('Merge captions', (d) => mergeCaptions(d, [clip.id, next.id]))
  if (r.ok) st().select([r.value])
  else toast(r.error, 'error')
}

/** Merge the selected cues of a track (they must follow each other). */
export function mergeSelected(ids: readonly Id[]): void {
  const r = st().apply('Merge captions', (d) => mergeCaptions(d, ids))
  if (r.ok) st().select([r.value])
  else toast(r.error, 'error')
}

export function FindReplace({ project, trackId }: { project: Project; trackId: Id | null }) {
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [caseSensitive, setCase] = useState(false)
  const [wholeWord, setWhole] = useState(false)
  const [allText, setAllText] = useState(false)
  const [at, setAt] = useState(0)
  const scope = allText || !trackId ? null : [trackId]
  const matches = useMemo(() => findInText(project, scope, find, { caseSensitive, wholeWord }), [project, scope?.[0], find, caseSensitive, wholeWord]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = matches.reduce((n, m) => n + m.count, 0)

  const go = (dir: 1 | -1) => {
    if (!matches.length) return
    const i = (((at + dir) % matches.length) + matches.length) % matches.length
    setAt(i)
    const c = project.clips[matches[i].clipId]
    if (c) {
      st().setPlayhead(c.start)
      st().select([c.id])
    }
  }
  const replaceAll = () => {
    const r = st().apply('Replace in captions', (p) => replaceInText(p, scope, find, replace, { caseSensitive, wholeWord }))
    if (r.ok) toast(`Replaced ${r.value} match${r.value === 1 ? '' : 'es'}`, 'success')
    else toast(r.error, 'error')
  }

  return (
    <div className="cap-find" data-testid="caption-find">
      <div className="cap-find__row">
        <Search size={13} />
        <input type="text" placeholder="Find in captions" value={find} onChange={(e) => (setFind(e.target.value), setAt(0))} aria-label="Find" data-testid="caption-find-input" onKeyDown={(e) => e.key === 'Enter' && go(e.shiftKey ? -1 : 1)} />
        <span className="cap-find__count mono" data-testid="caption-find-count" data-count={total}>
          {find ? `${matches.length ? `${Math.min(at + 1, matches.length)}/` : ''}${total}` : ''}
        </span>
        <button type="button" className="icon-btn" aria-label="Previous match" data-tooltip="Previous" disabled={!matches.length} onClick={() => go(-1)}>
          <ChevronUp size={13} />
        </button>
        <button type="button" className="icon-btn" aria-label="Next match" data-tooltip="Next" disabled={!matches.length} onClick={() => go(1)}>
          <ChevronDown size={13} />
        </button>
      </div>
      <div className="cap-find__row">
        <Replace size={13} />
        <input type="text" placeholder="Replace with" value={replace} onChange={(e) => setReplace(e.target.value)} aria-label="Replace with" data-testid="caption-replace-input" />
        <button type="button" className="btn" disabled={!total} onClick={replaceAll} data-testid="caption-replace-all">
          Replace all
        </button>
      </div>
      <div className="cap-find__row cap-find__opts">
        <label className="prop-check">
          <input type="checkbox" checked={caseSensitive} onChange={(e) => setCase(e.target.checked)} /> Match case
        </label>
        <label className="prop-check">
          <input type="checkbox" checked={wholeWord} onChange={(e) => setWhole(e.target.checked)} /> Whole words
        </label>
        <label className="prop-check">
          <input type="checkbox" checked={allText} onChange={(e) => setAllText(e.target.checked)} data-testid="caption-find-all-text" /> All text
        </label>
      </div>
    </div>
  )
}

export function Resplit({ trackId }: { trackId: Id }) {
  const [length, setLength] = useState('short')
  const [chars, setChars] = useState<number | null>(null)
  const run = () => {
    const r = st().apply('Re-split captions', (p) => resplitCaptionTrackPreset(p, trackId, length, chars))
    if (r.ok) toast(`Now ${r.value.length} captions`, 'success')
    else toast(r.error, 'error')
  }
  return (
    <div className="cap-find__row" data-testid="caption-resplit">
      <select value={length} onChange={(e) => setLength(e.target.value)} aria-label="Caption length" data-testid="caption-resplit-length">
        {CAPTION_LENGTHS.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
      <input className="cap-find__chars" type="number" min={8} max={120} placeholder="chars" value={chars ?? ''} onChange={(e) => setChars(e.target.value === '' ? null : Number(e.target.value))} aria-label="Max characters per caption" />
      <button type="button" className="btn" onClick={run} data-testid="caption-resplit-run" data-tooltip="Rebuild the captions from their word timing">
        Re-split
      </button>
    </div>
  )
}
