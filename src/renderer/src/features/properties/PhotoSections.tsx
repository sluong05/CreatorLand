/** Photo clip extras: Live Photo motion (PH-023). */
import type { ImageClip, Project } from '@core/model/types'
import { playLivePhotoMotion } from '../library/importMedia'

/** A photo whose still came with a Live Photo movie: switch the clip to the movie. */
export function LivePhotoSection({ clip, project }: { clip: ImageClip; project: Project }) {
  const media = project.media[clip.mediaId]
  if (!media?.livePhotoMotion) return null
  return (
    <div className="prop-section" data-testid="live-photo-section">
      <div className="prop-section__title">Live Photo</div>
      <div className="prop-row">
        <span className="library-note">This photo was saved with a short movie.</span>
        <button type="button" className="btn btn--small" data-testid="live-photo-play" onClick={() => void playLivePhotoMotion(clip.id)}>
          Play the movie
        </button>
      </div>
    </div>
  )
}
