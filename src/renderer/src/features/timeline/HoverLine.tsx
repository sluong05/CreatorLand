/**
 * The line under the timeline pointer: the skim line (skimming on, TL-005)
 * across all tracks, or the blade preview (blade tool, TL-006) on the hovered
 * track, or every track with ⇧. Reads the hover state from `useEditModes`
 * so pointer moves don't re-render the whole timeline.
 */
import { formatTimecode } from '@core/model/time'
import { useEditor } from '../../state/editor'
import { useEditModes } from './editModes'
import { HEADER_W, RULER_H, toX } from './geometry'

export function HoverLine({ pps, tracks, totalH }: { pps: number; tracks: { top: number; height: number }[]; totalH: number }) {
  const t = useEditModes((s) => s.hoverT)
  const track = useEditModes((s) => s.hoverTrack)
  const shift = useEditModes((s) => s.hoverShift)
  const tool = useEditModes((s) => s.tool)
  const skimming = useEditModes((s) => s.skimming)
  const playing = useEditor((s) => s.playing)
  const fps = useEditor((s) => s.project.settings.fps)
  if (t === null) return null
  const left = HEADER_W + toX(t, pps)
  const out = []
  if (tool === 'blade' && track >= 0 && track < tracks.length) {
    const lanes = shift ? tracks : [tracks[track]]
    for (const [i, l] of lanes.entries())
      out.push(<div key={`b${i}`} className="blade-line" data-testid="blade-line" style={{ left, top: RULER_H + l.top, height: l.height }} />)
  }
  if (skimming && !playing)
    out.push(
      <div key="skim" className="skim-line" data-testid="skim-line" data-t={t} style={{ left, top: 0, height: RULER_H + totalH }}>
        <span className="skim-line__time mono">{formatTimecode(t, fps)}</span>
      </div>
    )
  return out.length ? <>{out}</> : null
}
