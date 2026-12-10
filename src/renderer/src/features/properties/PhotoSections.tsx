/** Photo clip extras: Live Photo motion (PH-023), decorative frames (PH-018). */
import type { ImageClip, PhotoFrame, Project, VideoClip } from '@core/model/types'
import { PHOTO_FRAME_STYLES, setPhotoFrame } from '@core/composition/photoFrame'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { ColorInput } from '../../ui/ColorInput'
import { playLivePhotoMotion } from '../library/importMedia'

/** Frame around a photo or video (PH-018): style buttons and the frame colour. */
export function PhotoFrameSection({ clip }: { clip: ImageClip | VideoClip }) {
  const frame = clip.visual.photoFrame ?? null
  const set = (f: PhotoFrame | null, label: string, mergeKey?: string) => {
    const r = editorStore.getState().apply(label, (p) => void setPhotoFrame(p, [clip.id], f), mergeKey ? { mergeKey } : undefined)
    if (!r.ok) toast(r.error, 'error')
  }
  return (
    <div className="prop-section" data-testid="photo-frame-section">
      <div className="prop-section__title">Frame</div>
      <div className="seg-toggle" role="radiogroup" aria-label="Photo frame">
        <button type="button" role="radio" aria-checked={!frame} className={!frame ? 'is-on' : ''} data-frame="none" onClick={() => frame && set(null, 'Remove frame')}>
          None
        </button>
        {PHOTO_FRAME_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={frame?.style === s.id}
            className={frame?.style === s.id ? 'is-on' : ''}
            data-frame={s.id}
            onClick={() => frame?.style !== s.id && set({ style: s.id, color: s.color }, `Frame: ${s.label}`)}
          >
            {s.label}
          </button>
        ))}
      </div>
      {frame && (
        <div className="prop-inline">
          <span>Colour</span>
          <ColorInput value={frame.color} aria-label="Frame colour" data-testid="photo-frame-color" onChange={(v: string) => set({ ...frame, color: v }, 'Frame colour', `frame-${clip.id}`)} />
        </div>
      )}
    </div>
  )
}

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
