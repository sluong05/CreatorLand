/** Properties sections for motion tracking: track a video clip, and make clips follow a track. */
import { useState } from 'react'
import { attachToTrack, detachFromTrack, followersOf, setClipTracking } from '@core/tracking/attach'
import type { Clip, Id, Project, VideoClip, VisualClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { openTrackingDialog } from './TrackingDialog'

function run(label: string, fn: (p: Project) => void) {
  const r = editorStore.getState().apply(label, fn)
  if (!r.ok) toast(r.error, 'error')
}

const overlaps = (a: Clip, b: Clip) => a.start < b.start + b.duration && b.start < a.start + a.duration

/** On a video clip: start/redo/clear tracking and attach other clips to it. */
export function TrackingSection({ clip, project }: { clip: VideoClip; project: Project }) {
  const data = clip.tracking
  const followers = followersOf(project, clip.id)
  const candidates = Object.values(project.clips).filter((c): c is VisualClip => c.type !== 'audio' && c.id !== clip.id && overlaps(c, clip) && !followers.includes(c.id))
  const good = data ? data.samples.filter((s) => s.confidence >= 0.4).length : 0
  return (
    <div className="prop-section" data-testid="tracking-section">
      <div className="prop-section__title">Motion tracking</div>
      {data ? (
        <p className="library-note">
          Tracked {data.samples.length} frames{data.samples.length ? ` · clear in ${Math.round((good / data.samples.length) * 100)}%` : ''}
        </p>
      ) : (
        <p className="library-note">Follow a person or object so text, stickers or clips can move with it.</p>
      )}
      <div className="prop-row">
        <button type="button" className="btn btn--small" onClick={() => openTrackingDialog(clip.id)}>
          {data ? 'Track again…' : 'Track an object…'}
        </button>
        {data && (
          <button type="button" className="btn btn--small" onClick={() => run('Clear motion track', (p) => setClipTracking(p, clip.id, null))}>
            Clear
          </button>
        )}
      </div>
      {data && (
        <>
          {followers.length > 0 && (
            <ul className="tracking-followers">
              {followers.map((id) => (
                <li key={id}>
                  {project.clips[id]?.name}
                  <button type="button" className="btn btn--small" onClick={() => run('Stop following', (p) => detachFromTrack(p, id))}>
                    Detach
                  </button>
                </li>
              ))}
            </ul>
          )}
          {candidates.length > 0 && (
            <label className="prop-inline">
              <span>Attach</span>
              <select
                aria-label="Attach a clip to this track"
                value=""
                onChange={(e) => e.target.value && run('Follow motion track', (p) => attachToTrack(p, e.target.value, clip.id, { at: editorStore.getState().playhead }))}
              >
                <option value="">Choose a clip…</option>
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
    </div>
  )
}

/** On any visual clip: follow a tracked video clip (its position, or its mask: MK-019), or stop following. */
export function FollowSection({ clip, project }: { clip: VisualClip; project: Project }) {
  const link = clip.trackingLink
  const hasMask = clip.type !== 'adjustment' && clip.visual.mask.shape !== 'none'
  const [pick, setPick] = useState<'transform' | 'mask'>('transform')
  // Adjustment clips (blur regions) always move their mask.
  const target: 'transform' | 'mask' = link ? (link.target ?? (clip.type === 'adjustment' ? 'mask' : 'transform')) : clip.type === 'adjustment' ? 'mask' : hasMask ? pick : 'transform'
  // The mask may follow the clip's own track; the position may not.
  const tracked = Object.values(project.clips).filter((c): c is VideoClip => c.type === 'video' && !!c.tracking && (c.id !== clip.id || target === 'mask') && overlaps(c, clip))
  if (!link && tracked.length === 0 && !(hasMask && clip.type === 'video' && clip.tracking)) return null
  const source = link ? project.clips[link.sourceClipId] : undefined
  const attach = (sourceId: Id, followScale: boolean, tgt = target, followRotation = !!link?.followRotation) =>
    run(tgt === 'mask' ? 'Mask follows motion track' : 'Follow motion track', (p) => attachToTrack(p, clip.id, sourceId, { at: editorStore.getState().playhead, followScale, followRotation, target: tgt }))
  return (
    <div className="prop-section" data-testid="follow-section">
      <div className="prop-section__title">Follow motion</div>
      {link ? (
        <>
          <p className="library-note">
            {link.sourceClipId === clip.id ? 'The mask follows this clip’s own track' : `Following the track in “${source?.name ?? 'clip'}”`}.{' '}
            {link.target === 'mask' && clip.type !== 'adjustment' ? 'Its mask position keyframes are generated from the track.' : 'Its position keyframes are generated from the track.'}
          </p>
          <label className="prop-check">
            <input type="checkbox" checked={link.followScale} onChange={(e) => attach(link.sourceClipId, e.target.checked)} />
            Also follow size
          </label>
          <label className="prop-check">
            <input type="checkbox" data-testid="follow-rotation" checked={!!link.followRotation} onChange={(e) => attach(link.sourceClipId, link.followScale, link.target ?? 'transform', e.target.checked)} />
            Also follow rotation
          </label>
          <button type="button" className="btn btn--small" onClick={() => run('Stop following', (p) => detachFromTrack(p, clip.id))}>
            Stop following
          </button>
        </>
      ) : (
        <>
          {hasMask && (
            <label className="prop-inline">
              <span>Moves</span>
              <select aria-label="What follows the track" data-testid="follow-target" value={pick} onChange={(e) => setPick(e.target.value as 'transform' | 'mask')}>
                <option value="transform">The whole clip</option>
                <option value="mask">Only the mask</option>
              </select>
            </label>
          )}
          <label className="prop-inline">
            <span>Follow</span>
            <select aria-label="Follow a tracked clip" data-testid="follow-source" value="" onChange={(e) => e.target.value && attach(e.target.value, false)}>
              <option value="">Choose a tracked clip…</option>
              {tracked.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id === clip.id ? `${c.name} (this clip)` : c.name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </div>
  )
}
