/**
 * Stabilize (video clips): pick a strength; the first time, the clip's camera
 * motion is analysed (with progress), then preview and export steady the
 * picture and zoom in just enough to hide the moving edges.
 */
import { correctionFor, STABILIZE_LEVELS } from '@core/stabilize/stabilize'
import { setStabilizeLevel, stabilizeNeedsAnalysis } from '@core/stabilize/stabilizeOps'
import type { Project, StabilizeLevel, VideoClip } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { cancelStabilizeAnalysis, startStabilizeAnalysis, useStabilizeJobs } from './stabilizeJobs'

const LEVELS: { id: StabilizeLevel; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'minimal', label: STABILIZE_LEVELS.minimal.label },
  { id: 'recommended', label: STABILIZE_LEVELS.recommended.label },
  { id: 'max', label: STABILIZE_LEVELS.max.label }
]

function setLevel(clip: VideoClip, level: StabilizeLevel) {
  const r = editorStore.getState().apply('Stabilize', (p) => setStabilizeLevel(p, clip.id, level))
  if (!r.ok) {
    toast(r.error, 'error')
    return
  }
  const fresh = editorStore.getState().project
  const c = fresh.clips[clip.id] as VideoClip
  if (level !== 'off' && stabilizeNeedsAnalysis(c, fresh.media[c.mediaId])) void startStabilizeAnalysis(clip.id)
}

export function StabilizeSection({ clip, project }: { clip: VideoClip; project: Project }) {
  const job = useStabilizeJobs((s) => s.jobs[clip.id])
  const st = clip.stabilization
  const level = st?.level ?? 'off'
  const media = project.media[clip.mediaId]
  const stale = level !== 'off' && !!st?.analysis && stabilizeNeedsAnalysis(clip, media)
  const corr = level !== 'off' && st?.analysis && st.analysis.frames > 1 ? correctionFor(st.analysis, level) : null
  return (
    <div className="prop-section" data-testid="stabilize-section">
      <div className="prop-section__title">Stabilize</div>
      <div className="seg-toggle stabilize-levels" role="radiogroup" aria-label="Stabilization strength">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            aria-checked={level === l.id}
            className={level === l.id ? 'is-on' : ''}
            data-level={l.id}
            onClick={() => setLevel(clip, l.id)}
          >
            {l.label}
          </button>
        ))}
      </div>
      {job ? (
        <div className="stabilize-progress" data-testid="stabilize-progress">
          <span className="library-note">Analyzing camera motion… {Math.round(job.progress * 100)}%</span>
          <div className="tracking-dialog__progress stabilize-progress__bar">
            <div style={{ width: `${job.progress * 100}%` }} />
          </div>
          <button type="button" className="btn btn--small" onClick={() => cancelStabilizeAnalysis(clip.id)}>
            Cancel
          </button>
        </div>
      ) : level === 'off' ? (
        <p className="library-note">Smooth out handheld shake. Stronger settings zoom in a little more to hide the edges.</p>
      ) : !st?.analysis ? (
        <div className="prop-row">
          <span className="library-note">Not analyzed yet.</span>
          <button type="button" className="btn btn--small" onClick={() => void startStabilizeAnalysis(clip.id)}>
            Analyze
          </button>
        </div>
      ) : (
        <>
          <p className="library-note" data-testid="stabilize-status">
            Stabilized · zoom {corr ? `${Math.round((corr.zoom - 1) * 100)}%` : '0%'}
            {corr && corr.limited > 0.02 ? ` · shake too strong to fully remove in ${Math.round(corr.limited * 100)}% of frames` : ''}
          </p>
          {stale && (
            <div className="prop-row">
              <span className="library-note">The clip now shows footage that wasn’t analyzed.</span>
              <button type="button" className="btn btn--small" onClick={() => void startStabilizeAnalysis(clip.id)}>
                Analyze again
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
