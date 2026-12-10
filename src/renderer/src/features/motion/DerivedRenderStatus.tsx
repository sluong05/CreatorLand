/**
 * Status of a clip's derived render (noise reduction / optical-flow slow-mo,
 * core/media/derivedVideo.ts): progress with Cancel while the media job runs,
 * "ready" when preview and export use it, and Render again after a cancel or
 * failure. Until the render is ready the clip plays the original (frame
 * blending for optical flow).
 */
import { derivedRequestFor, findDerived } from '@core/media/derivedVideo'
import type { Project, VideoClip } from '@core/model/types'
import { api } from '../../platform/api'
import { derivedJobFor, requestDerived, useMediaJobs } from '../library/mediaJobs'

export function DerivedRenderStatus({ clip, project, what }: { clip: VideoClip; project: Project; what: string }) {
  const req = derivedRequestFor(project, clip)
  const media = project.media[clip.mediaId]
  const job = useMediaJobs((s) => derivedJobFor(s.jobs, media, req))
  if (!req || !media) return null
  const ready = !!findDerived(media, req)
  if (ready)
    return (
      <p className="library-note" data-testid="derived-status" data-state="ready">
        {what} ready: preview and export use it.
      </p>
    )
  if (media.missing) return <p className="library-note">The media file is offline.</p>
  if (job && (job.state === 'queued' || job.state === 'running'))
    return (
      <div className="stabilize-progress" data-testid="derived-status" data-state={job.state}>
        <span className="library-note">
          {job.state === 'queued' ? `${what}: waiting for other renders…` : `Rendering ${what.toLowerCase()}… ${Math.round(job.progress * 100)}%`}
        </span>
        <div className="tracking-dialog__progress stabilize-progress__bar">
          <div style={{ width: `${job.progress * 100}%` }} />
        </div>
        <button type="button" className="btn btn--small" data-testid="derived-cancel" onClick={() => void api.media.cancelJob(job.id)}>
          Cancel
        </button>
      </div>
    )
  return (
    <div className="prop-row" data-testid="derived-status" data-state={job?.state ?? 'none'}>
      <span className="library-note">
        {job?.state === 'failed' ? `Render failed: ${job.error ?? 'unknown error'}` : job?.state === 'cancelled' ? 'Render cancelled.' : 'Not rendered yet.'}
      </span>
      <button type="button" className="btn btn--small" data-testid="derived-render" onClick={() => void requestDerived(media, req)}>
        {job ? 'Render again' : 'Render'}
      </button>
    </div>
  )
}
