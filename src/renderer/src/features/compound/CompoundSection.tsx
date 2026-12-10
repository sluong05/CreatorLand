/**
 * Properties of a compound clip (TL-019): its contents (rename, edit, break
 * apart), playback speed, and the sound of everything inside (volume, mute,
 * fades). Visual props (transform, adjust, colour, animation, effects, masks)
 * use the ordinary sections, like a video clip.
 */
import { Layers } from 'lucide-react'
import { MAX_CLIP_SPEED, MIN_CLIP_SPEED } from '@core/speed/speedOps'
import { setClipSpeed } from '@core/timeline/operations'
import { sequenceDuration } from '@core/timeline/compound'
import { formatTimecode } from '@core/model/time'
import type { CompoundClip, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'
import { breakApartSelection, openCompoundClip } from '../../app/commands'

function apply(label: string, fn: (p: Project) => void, mergeKey?: string): void {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

function editCompound(id: string, label: string, key: string | undefined, fn: (c: CompoundClip) => void): void {
  apply(
    label,
    (p) => {
      const c = p.clips[id]
      if (c?.type === 'compound') fn(c)
    },
    key
  )
}

export function CompoundSection({ clip, project }: { clip: CompoundClip; project: Project }) {
  const seq = project.sequences?.[clip.sequenceId]
  const total = sequenceDuration(project, clip.sequenceId)
  const inner = seq ? Object.keys(seq.clips).length : 0
  const fps = project.settings.fps
  const users = Object.values(project.clips).filter((c) => c.type === 'compound' && c.sequenceId === clip.sequenceId).length
  return (
    <div className="prop-section" data-testid="compound-section">
      <div className="prop-section__title">
        <Layers size={13} /> Compound contents
      </div>
      <div className="prop-kv">
        <span>Contents</span>
        <input
          key={clip.sequenceId}
          className="prop-name__input"
          data-testid="compound-name"
          defaultValue={seq?.name ?? ''}
          aria-label="Compound name"
          onBlur={(e) => {
            const name = e.target.value.trim()
            if (!seq || !name || name === seq.name) return
            apply('Rename compound', (p) => {
              const s = p.sequences?.[clip.sequenceId]
              if (s) s.name = name
            })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <span>Clips inside</span>
        <span>{inner}</span>
        <span>Length</span>
        <span className="mono">{formatTimecode(total, fps)}</span>
        <span>Shows from</span>
        <span className="mono">{formatTimecode(clip.sourceIn, fps)}</span>
      </div>
      {users > 1 && <p className="library-note">{users} clips show these contents; edits inside change all of them.</p>}
      <div className="prop-row">
        <button type="button" className="btn btn--primary btn--small" data-testid="compound-open" onClick={() => openCompoundClip(clip.id)}>
          Edit contents
        </button>
        <button type="button" className="btn btn--small" data-testid="compound-break-apart" onClick={() => breakApartSelection([clip.id])}>
          Break apart
        </button>
      </div>
      <div className="prop-grid">
        <NumberField
          label="Speed"
          value={clip.speed}
          suffix="×"
          precision={2}
          min={MIN_CLIP_SPEED}
          max={MAX_CLIP_SPEED}
          step={0.05}
          onChange={(v, k) => apply('Change speed', (p) => setClipSpeed(p, clip.id, v), k)}
        />
        <NumberField
          label="Volume"
          value={clip.audio.volume * 100}
          suffix="%"
          min={0}
          max={500}
          onChange={(v, k) => editCompound(clip.id, 'Volume', k, (c) => void (c.audio.volume = v / 100))}
        />
        <NumberField
          label="Fade in"
          value={clip.audio.fadeIn / 1e6}
          suffix="s"
          precision={2}
          min={0}
          max={clip.duration / 1e6}
          step={0.05}
          onChange={(v, k) => editCompound(clip.id, 'Fade in', k, (c) => void (c.audio.fadeIn = Math.round(Math.min(v * 1e6, c.duration))))}
        />
        <NumberField
          label="Fade out"
          value={clip.audio.fadeOut / 1e6}
          suffix="s"
          precision={2}
          min={0}
          max={clip.duration / 1e6}
          step={0.05}
          onChange={(v, k) => editCompound(clip.id, 'Fade out', k, (c) => void (c.audio.fadeOut = Math.round(Math.min(v * 1e6, c.duration))))}
        />
      </div>
      <label className="prop-check">
        <input type="checkbox" data-testid="compound-mute" checked={clip.audio.muted} onChange={(e) => editCompound(clip.id, e.target.checked ? 'Mute' : 'Unmute', undefined, (c) => void (c.audio.muted = e.target.checked))} />
        Mute sound inside
      </label>
    </div>
  )
}
