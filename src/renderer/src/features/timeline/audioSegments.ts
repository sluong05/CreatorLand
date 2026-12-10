/**
 * Resolved audio segments per clip for drawing waveforms (AU-042: ducking and
 * transition crossfades follow the waveform). Segments are reused while
 * nothing that affects a clip's gain changed, so memoized clip views don't
 * re-render on unrelated edits.
 */
import { useMemo, useRef } from 'react'
import { resolveAudio, type AudioSegment } from '@core/composition/resolve'
import type { Id, Project } from '@core/model/types'

function signature(s: AudioSegment): string {
  return JSON.stringify([s.start, s.duration, s.sourceIn, s.normalizeGain, s.fadeIn, s.fadeOut, s.clipStart, s.clipDuration, s.xfadeIn, s.xfadeOut, s.duck])
}

export function useAudioSegments(project: Project): ReadonlyMap<Id, AudioSegment> {
  const prev = useRef(new Map<Id, { sig: string; seg: AudioSegment }>())
  return useMemo(() => {
    const out = new Map<Id, AudioSegment>()
    const next = new Map<Id, { sig: string; seg: AudioSegment }>()
    for (const seg of resolveAudio(project)) {
      const sig = signature(seg)
      const old = prev.current.get(seg.clipId)
      const use = old && old.sig === sig && old.seg.clip === seg.clip ? old.seg : seg
      next.set(seg.clipId, { sig, seg: use })
      out.set(seg.clipId, use)
    }
    prev.current = next
    return out
  }, [project])
}
