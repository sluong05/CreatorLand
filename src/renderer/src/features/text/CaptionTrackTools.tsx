/**
 * More caption tools for the subtitle editor: start / end time fields per cue
 * (TX-038), automatic keyword highlight (TX-044), linked caption positions and
 * platform safe areas (TX-055). Each change is one undo step.
 */
import { useEffect, useState } from 'react'
import { clipEnd, getTrack } from '@core/model/queries'
import { clearKeywords, captionPositionsLinked, highlightKeywords, safeCaptionY, setCaptionTrackPosition, setCueTiming, SAFE_AREAS } from '@core/text/captionTools'
import { formatCueTime, parseCueTime } from '@core/text/subtitleFormats'
import { DEFAULT_EMPHASIS_COLOR } from '@core/text/textLook'
import type { Id, Project, TextClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { useSafeArea } from './safeAreaPref'
import { addCaptionEmojis, removeCaptionEmojis } from '@core/text/captionEmoji'

const st = () => editorStore.getState()

function TimeInput({ value, label, testId, onCommit }: { value: number; label: string; testId: string; onCommit(us: number): void }) {
  const [text, setText] = useState(formatCueTime(value))
  const [bad, setBad] = useState(false)
  useEffect(() => {
    setText(formatCueTime(value))
    setBad(false)
  }, [value])
  const commit = () => {
    const us = parseCueTime(text)
    if (us === null) {
      setBad(true)
      return toast('Type a time like 00:03.50', 'error')
    }
    if (us !== value) onCommit(us)
    else setText(formatCueTime(value))
  }
  return (
    <input
      className={`cue__tc${bad ? ' is-bad' : ''}`}
      value={text}
      aria-label={label}
      data-testid={testId}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        } else if (e.key === 'Escape') {
          setText(formatCueTime(value))
          setBad(false)
        }
      }}
    />
  )
}

/** Start and end fields of one cue; times are clamped by the neighbouring cues. */
export function CueTimes({ clip }: { clip: TextClip }) {
  const set = (times: { start?: number; end?: number }) => {
    const r = st().apply('Caption timing', (p) => setCueTiming(p, clip.id, times))
    if (!r.ok) return toast(r.error, 'error')
    const asked = times.start ?? times.end
    const got = times.start !== undefined ? r.value.start : r.value.end
    if (asked !== got) toast('Adjusted to fit between the neighbouring captions', 'info')
  }
  return (
    <span className="cue__times">
      <TimeInput value={clip.start} label="Caption start" testId="cue-start" onCommit={(start) => set({ start })} />
      <TimeInput value={clipEnd(clip)} label="Caption end" testId="cue-end" onCommit={(end) => set({ end })} />
    </span>
  )
}

/** Keyword highlight, linked positions and safe area for one caption track. */
export function CaptionTrackTools({ project, trackId, firstCue }: { project: Project; trackId: Id; firstCue: TextClip | undefined }) {
  const track = getTrack(project, trackId)
  const [keywords, setKeywords] = useState('')
  const [color, setColor] = useState(firstCue?.text.emphasisColor ?? DEFAULT_EMPHASIS_COLOR)
  const [perCaption, setPerCaption] = useState(2)
  const [emojiAt, setEmojiAt] = useState<'end' | 'start'>('end')
  const safeId = useSafeArea((s) => s.id)
  const setSafe = useSafeArea((s) => s.set)
  if (!track) return null
  const linked = captionPositionsLinked(track)
  const highlight = () => {
    const list = keywords
      .split(/[,\n]/)
      .map((k) => k.trim())
      .filter(Boolean)
    const r = st().apply('Highlight keywords', (p) => highlightKeywords(p, trackId, { keywords: list, perCaption, color }))
    if (r.ok) toast(r.value ? `Highlighted ${r.value} keywords` : 'No keywords found', r.value ? 'success' : 'info')
    else toast(r.error, 'error')
  }
  const clear = () => {
    const r = st().apply('Clear keyword highlights', (p) => clearKeywords(p, trackId))
    if (!r.ok) toast(r.error, 'error')
  }
  return (
    <div className="cap-find" data-testid="caption-track-tools">
      <div className="text-lib__sub">Keywords</div>
      <input value={keywords} placeholder="Always highlight (comma separated)" onChange={(e) => setKeywords(e.target.value)} aria-label="Keywords to highlight" data-testid="keyword-list" />
      <div className="cap-find__row">
        <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Highlight colour" data-testid="keyword-color" />
        <select value={perCaption} onChange={(e) => setPerCaption(Number(e.target.value))} aria-label="Keywords per caption">
          {[1, 2, 3].map((n) => (
            <option key={n} value={n}>
              {n} per caption
            </option>
          ))}
        </select>
        <button type="button" className="btn" onClick={highlight} data-testid="keyword-highlight" data-tooltip="Colour the important words (your keywords, numbers, long and rare words) in every caption">
          Highlight
        </button>
        <button type="button" className="btn" onClick={clear} data-testid="keyword-clear">
          Clear
        </button>
      </div>
      <div className="text-lib__sub">Emoji</div>
      <div className="cap-find__row">
        <select value={emojiAt} onChange={(e) => setEmojiAt(e.target.value as 'end' | 'start')} aria-label="Emoji position" data-testid="caption-emoji-position">
          <option value="end">At the end</option>
          <option value="start">At the start</option>
        </select>
        <button
          type="button"
          className="btn"
          data-testid="caption-emoji-add"
          data-tooltip="Add one emoji that fits the words to each caption (captions that already have one are skipped)"
          onClick={() => {
            const r = st().apply('Add caption emoji', (p) => addCaptionEmojis(p, { trackId }, { position: emojiAt }))
            if (r.ok) toast(r.value ? `Added emoji to ${r.value} caption${r.value > 1 ? 's' : ''}` : 'No caption had words with a matching emoji', r.value ? 'success' : 'info')
            else toast(r.error, 'error')
          }}
        >
          Add emoji
        </button>
        <button
          type="button"
          className="btn"
          data-testid="caption-emoji-remove"
          onClick={() => {
            const r = st().apply('Remove caption emoji', (p) => removeCaptionEmojis(p, { trackId }))
            if (!r.ok) toast(r.error, 'error')
          }}
        >
          Remove
        </button>
      </div>
      <div className="text-lib__sub">Position</div>
      <label className="prop-check">
        <input
          type="checkbox"
          checked={linked}
          data-testid="caption-link-positions"
          onChange={(e) => {
            const on = e.target.checked
            st().apply(on ? 'Link caption positions' : 'Unlink caption positions', (p) => {
              const t = getTrack(p, trackId)
              if (t) t.linkCaptionPositions = on
            })
          }}
        />
        Move all captions together
      </label>
      <div className="cap-find__row">
        <select value={safeId} onChange={(e) => setSafe(e.target.value)} aria-label="Safe area guide" data-testid="caption-safe-area">
          {SAFE_AREAS.map((a) => (
            <option key={a.id} value={a.id}>
              Safe area: {a.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn"
          data-testid="caption-fit-safe"
          data-tooltip="Put every caption on this track just above the bottom of the safe area"
          onClick={() => {
            const r = st().apply('Move captions into safe area', (p) => setCaptionTrackPosition(p, trackId, { x: 0.5, y: safeCaptionY(safeId) }))
            if (!r.ok) toast(r.error, 'error')
          }}
        >
          Fit captions
        </button>
      </div>
    </div>
  )
}
