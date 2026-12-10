/**
 * Beat marks drawn along the bottom of an audible clip (AU-036 / TL-045):
 * detected beats plus beats added by hand (AU-037), mapped through the clip's
 * trim, speed, speed ramp and reverse (core/beats/beatOps.ts `beatsInClip`).
 * Downbeats (bar starts) are taller. On a selected clip a click on a mark
 * removes that beat (one undo step); otherwise marks ignore the pointer.
 */
import '../../styles/audioTools.css'
import { memo, type ReactElement } from 'react'
import { beatsInClip, removeBeat } from '@core/beats/beatOps'
import type { Micros } from '@core/model/time'
import type { AudibleClip, MediaAsset } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { toX } from './geometry'

/** Most marks drawn per clip (dense beats at low zoom are thinned). */
const MIN_GAP_PX = 3

function ClipBeatsImpl({ clip, media, pps, view0, view1, selected }: { clip: AudibleClip; media: MediaAsset; pps: number; view0: Micros; view1: Micros; selected: boolean }) {
  const beats = beatsInClip(clip, media)
  if (!beats.length) return null
  const marks: ReactElement[] = []
  let lastX = -Infinity
  for (const b of beats) {
    if (b.t < view0 || b.t > view1) continue
    const x = toX(b.t - clip.start, pps)
    if (x - lastX < MIN_GAP_PX && !b.downbeat) continue
    lastX = x
    marks.push(
      <span
        key={`${b.index}:${b.src}`}
        className={`clip-beat${b.downbeat ? ' clip-beat--bar' : ''}${b.index < 0 ? ' clip-beat--manual' : ''}`}
        style={{ left: x }}
        data-beat-t={b.t}
        data-beat-src={b.src}
        title={selected ? 'Click to remove this beat' : undefined}
        onPointerDown={
          selected
            ? (e) => {
                e.stopPropagation()
                e.preventDefault()
                const src = b.src
                if (src == null) return
                const r = editorStore.getState().apply('Remove beat', (p) => removeBeat(p, clip.id, src))
                if (!r.ok) toast(r.error, 'error')
              }
            : undefined
        }
      />
    )
  }
  return (
    <div className={`clip-beats${selected ? ' is-interactive' : ''}`} data-testid="clip-beats" data-count={beats.length}>
      {marks}
    </div>
  )
}

export const ClipBeats = memo(ClipBeatsImpl)
