/**
 * Reduce video noise (core/media/derivedVideo.ts): a cached FFmpeg render of
 * the clip's span (hqdn3d for Low/Medium, nlmeans for High) that preview and
 * export decode instead of the original. Off restores the original.
 */
import type { DenoiseLevel, Project, VideoClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { DerivedRenderStatus } from './DerivedRenderStatus'

const LEVELS: { id: DenoiseLevel | 'off'; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' }
]

/** Set (or clear) noise reduction on clips. Returns false if the edit was refused. */
export function setNoiseReduction(clipIds: readonly string[], level: DenoiseLevel | 'off'): boolean {
  const r = editorStore.getState().apply(level === 'off' ? 'Noise reduction off' : `Noise reduction: ${level}`, (p) => {
    for (const id of clipIds) {
      const c = p.clips[id]
      if (c?.type !== 'video') continue
      if (level === 'off') delete c.noiseReduction
      else c.noiseReduction = level
    }
  })
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

/** Set (or clear) deflicker (VE-030) on clips. Returns false if the edit was refused. */
export function setDeflicker(clipIds: readonly string[], level: DenoiseLevel | 'off'): boolean {
  const r = editorStore.getState().apply(level === 'off' ? 'Deflicker off' : `Deflicker: ${level}`, (p) => {
    for (const id of clipIds) {
      const c = p.clips[id]
      if (c?.type !== 'video') continue
      if (level === 'off') delete c.deflicker
      else c.deflicker = level
    }
  })
  if (!r.ok) toast(r.error, 'error')
  return r.ok
}

/** Deflicker (VE-030 / FX-024 / AI-032): a cached render with frame brightness evened out. */
export function DeflickerSection({ clip, project }: { clip: VideoClip; project: Project }) {
  const level = clip.deflicker ?? 'off'
  return (
    <div className="prop-section" data-testid="deflicker-section">
      <div className="prop-section__title">Deflicker</div>
      <div className="seg-toggle" role="radiogroup" aria-label="Deflicker strength">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={level === l.id}
            className={level === l.id ? 'is-on' : ''}
            data-level={l.id}
            onClick={() => level !== l.id && setDeflicker([clip.id], l.id)}
          >
            {l.label}
          </button>
        ))}
      </div>
      {level === 'off' ? (
        <p className="library-note">Evens out brightness that pulses from frame to frame (timelapses, LED or mains lighting). Renders in the background; the original shows until it is ready.</p>
      ) : (
        <DerivedRenderStatus clip={clip} project={project} what="Deflicker" />
      )}
    </div>
  )
}

export function NoiseReductionSection({ clip, project }: { clip: VideoClip; project: Project }) {
  const level = clip.noiseReduction ?? 'off'
  return (
    <div className="prop-section" data-testid="denoise-section">
      <div className="prop-section__title">Reduce noise</div>
      <div className="seg-toggle" role="radiogroup" aria-label="Noise reduction strength">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={level === l.id}
            className={level === l.id ? 'is-on' : ''}
            data-level={l.id}
            onClick={() => level !== l.id && setNoiseReduction([clip.id], l.id)}
          >
            {l.label}
          </button>
        ))}
      </div>
      {level === 'off' ? (
        <p className="library-note">Cleans up grain from low light or high ISO. Renders in the background; the original shows until it is ready.</p>
      ) : (
        <DerivedRenderStatus clip={clip} project={project} what="Noise reduction" />
      )}
    </div>
  )
}
