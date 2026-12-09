/** Properties section for a video clip's follow-cam (one-click "follow this player" camera). */
import { FOLLOW_ZOOM_MAX, FOLLOW_ZOOM_MIN, refreshFollowCam, removeFollowCam } from '@core/ai/followCam'
import type { Project, VideoClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { openFollowCam } from './FollowCamDialog'

function run(label: string, fn: (p: Project) => void, mergeKey?: string) {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

export function FollowCamSection({ clip }: { clip: VideoClip }) {
  const fc = clip.followCam
  return (
    <div className="prop-section" data-testid="followcam-section">
      <div className="prop-section__title">Follow-cam</div>
      {fc ? (
        <>
          <p className="library-note">The camera follows the player you picked. Its path is the clip’s position keyframes.</p>
          <label className="prop-inline">
            <span>Smoothness</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={fc.smoothing}
              aria-label="Follow-cam smoothness"
              data-testid="followcam-smoothing"
              onChange={(e) => run('Follow-cam smoothness', (p) => refreshFollowCam(p, clip.id, { smoothing: Number(e.target.value) }), `followcam-smooth-${clip.id}`)}
            />
            <span className="mono">{fc.smoothing < 0.35 ? 'quick' : fc.smoothing > 0.75 ? 'calm' : 'balanced'}</span>
          </label>
          <label className="prop-inline">
            <span>Zoom</span>
            <input
              type="range"
              min={FOLLOW_ZOOM_MIN}
              max={FOLLOW_ZOOM_MAX}
              step={0.05}
              value={fc.zoom}
              aria-label="Follow-cam zoom"
              data-testid="followcam-zoom"
              onChange={(e) => run('Follow-cam zoom', (p) => refreshFollowCam(p, clip.id, { zoom: Number(e.target.value) }), `followcam-zoom-${clip.id}`)}
            />
            <span className="mono">{Math.round(fc.zoom * 100)}%</span>
          </label>
          <div className="prop-row">
            <button type="button" className="btn btn--small" onClick={() => openFollowCam(clip.id, true)} data-tooltip="Camera on the wrong person? Go to that moment and click the right player">
              Fix from here…
            </button>
            <button type="button" className="btn btn--small" onClick={() => openFollowCam(clip.id)}>
              Another player…
            </button>
            <button type="button" className="btn btn--small" onClick={() => run('Remove follow-cam', (p) => removeFollowCam(p, clip.id))}>
              Remove
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="library-note">Click a player and the camera follows them, e.g. to turn courtside footage into a 9:16 Reel.</p>
          <button type="button" className="btn btn--small" data-testid="followcam-open" onClick={() => openFollowCam(clip.id)}>
            Follow a player…
          </button>
        </>
      )}
    </div>
  )
}
