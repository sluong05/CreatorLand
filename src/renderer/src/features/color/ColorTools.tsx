/**
 * Auto adjust row (Adjust section) and the Colour match panel (Color section).
 * Both write ordinary Adjust slider values through colorTools.ts.
 */
import { useState } from 'react'
import { Wand2 } from 'lucide-react'
import { scaleSolved } from '@core/effects/colorAnalysis'
import type { Id, VisualClip } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { NumberField } from '../../ui/NumberField'
import { clipLocal } from '../keyframes/keyframeState'
import { isColorClip, runAutoAdjust, runColorMatch, setSolvedStrength, useColorTools, type SolvedResult } from './colorActions'

/** Whether the clip still holds the values of `r` (not edited or undone since). */
function isLive(clip: VisualClip, r: SolvedResult | null): r is SolvedResult {
  if (!r || r.clipId !== clip.id) return false
  const v = scaleSolved(r.solved, r.strength)
  const a = clip.visual.adjustments as unknown as Record<string, number | undefined>
  return Object.entries(v).every(([k, x]) => Math.abs((a[k] ?? 0) - (x as number)) < 1e-6)
}

export function AutoAdjustRow({ clip }: { clip: VisualClip }) {
  const busy = useColorTools((s) => s.busy)
  const auto = useColorTools((s) => s.auto)
  if (!isColorClip(clip)) return null
  const live = isLive(clip, auto)
  const running = busy?.clipId === clip.id && busy.what === 'auto'
  return (
    <div className="color-auto" data-testid="auto-adjust">
      <button
        type="button"
        className="btn"
        disabled={!!busy}
        onClick={() => void runAutoAdjust(clip.id)}
        data-testid="auto-adjust-run"
        data-tooltip="Analyse the clip and set exposure, contrast, white balance and tone automatically"
      >
        <Wand2 size={13} />
        {running ? 'Analysing…' : 'Auto adjust'}
      </button>
      {live && (
        <div className="color-auto__strength" data-testid="auto-adjust-strength">
          <NumberField label="Strength" value={auto.strength} displayScale={100} suffix="%" min={0} max={1} onChange={(v) => setSolvedStrength('auto', v)} />
        </div>
      )}
    </div>
  )
}

/** Colour match: pick a reference clip; its frame under the playhead (or its middle) is the target look. */
export function ColorMatchPanel({ clip }: { clip: VisualClip }) {
  const busy = useColorTools((s) => s.busy)
  const match = useColorTools((s) => s.match)
  const clips = useEditor((s) => s.project.clips)
  const tracks = useEditor((s) => s.project.tracks)
  const playhead = useEditor((s) => s.playhead)
  const candidates = Object.values(clips)
    .filter((c) => c.id !== clip.id && isColorClip(c))
    .sort((a, b) => a.start - b.start || tracks.findIndex((t) => t.id === a.trackId) - tracks.findIndex((t) => t.id === b.trackId))
  const [pick, setPick] = useState<Id | ''>('')
  const refId = pick && clips[pick] ? pick : (candidates[0]?.id ?? '')
  if (!isColorClip(clip)) return <p className="fx-hint">Colour match works on video and photo clips.</p>
  const ref = refId ? clips[refId] : undefined
  const refLocal = ref ? (clipLocal(ref, playhead).inside ? clipLocal(ref, playhead).local : Math.floor(ref.duration / 2)) : 0
  const live = isLive(clip, match)
  const running = busy?.clipId === clip.id && busy.what === 'match'
  return (
    <div className="color-match" data-testid="color-match">
      {candidates.length === 0 ? (
        <p className="fx-hint">Add another video or photo clip to use as the reference.</p>
      ) : (
        <>
          <label className="color-match__row">
            <span>Reference</span>
            <select value={refId} onChange={(e) => setPick(e.target.value)} aria-label="Reference clip" data-testid="color-match-ref">
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <p className="fx-hint">
            {ref && clipLocal(ref, playhead).inside ? 'Uses the reference frame under the playhead.' : 'Uses the middle frame of the reference (put the playhead over it to pick a frame).'}
          </p>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!!busy || !refId}
            onClick={() => void runColorMatch(clip.id, refId, refLocal)}
            data-testid="color-match-run"
          >
            {running ? 'Matching…' : 'Match colour'}
          </button>
          {live && (
            <div className="color-auto__strength" data-testid="color-match-strength">
              <NumberField label="Strength" value={match.strength} displayScale={100} suffix="%" min={0} max={1} onChange={(v) => setSolvedStrength('match', v)} />
            </div>
          )}
        </>
      )}
    </div>
  )
}
