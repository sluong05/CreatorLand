/**
 * Stabilize (video clips): pick a strength; the first time, the clip's camera
 * motion is analysed (with progress), then preview and export steady the
 * picture and zoom in just enough to hide the moving edges.
 */
import { useRef } from 'react'
import { correctionFor, STABILIZE_LEVELS } from '@core/stabilize/stabilize'
import { setRollingShutter, setStabilizeLevel, stabilizeNeedsAnalysis } from '@core/stabilize/stabilizeOps'
import { MAX_READOUT_MS, readoutEstimateFor, readoutFrames, rollingShutterSetting } from '@core/stabilize/rollingShutter'
import type { Project, RollingShutter, StabilizeLevel, VideoClip } from '@core/model/types'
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

function setShutter(clip: VideoClip, value: RollingShutter, mergeKey?: string) {
  const r = editorStore.getState().apply('Rolling shutter', (p) => setRollingShutter(p, clip.id, value), mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

let sliderSeq = 0

/**
 * Rolling-shutter (wobble / skew) correction: Auto measures the phone
 * sensor's readout time from the footage; Custom sets it by hand.
 */
function RollingShutterRow({ clip }: { clip: VideoClip }) {
  const st = clip.stabilization!
  const a = st.analysis!
  const setting = rollingShutterSetting(st)
  const est = readoutEstimateFor(a)
  const sliderKey = useRef<string | undefined>(undefined)
  const mode = typeof setting === 'number' ? 'custom' : setting
  const currentMs = typeof setting === 'number' ? setting : est ? est.ms : 10
  const pick = (m: 'auto' | 'off' | 'custom') => setShutter(clip, m === 'custom' ? Math.round(currentMs * 10) / 10 : m)
  return (
    <div className="rolling-shutter" data-testid="rolling-shutter">
      <div className="prop-row">
        <span className="library-note">Rolling shutter fix</span>
      </div>
      <div className="seg-toggle" role="radiogroup" aria-label="Rolling shutter fix">
        {(['auto', 'off', 'custom'] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'is-on' : ''} data-rs={m} onClick={() => pick(m)}>
            {m === 'auto' ? 'Auto' : m === 'off' ? 'Off' : 'Custom'}
          </button>
        ))}
      </div>
      {mode === 'custom' && (
        <div className="prop-row">
          <input
            type="range"
            min={0}
            max={MAX_READOUT_MS}
            step={0.5}
            value={currentMs}
            aria-label="Sensor readout time"
            data-testid="rs-readout"
            onPointerDown={() => (sliderKey.current = `rs-${clip.id}-${++sliderSeq}`)}
            onChange={(e) => setShutter(clip, Number(e.target.value), sliderKey.current)}
          />
          <span className="library-note">{currentMs.toFixed(1)} ms</span>
        </div>
      )}
      <p className="library-note" data-testid="rs-status">
        {mode === 'off'
          ? 'Fast pans may lean and wobble.'
          : mode === 'custom'
            ? 'Raise it if vertical lines still lean during pans, lower it if they lean the other way.'
            : !est
              ? 'Analyze again to fix rolling-shutter wobble on this clip.'
              : est.measured
                ? `Straightening pans and wobble · sensor readout ${est.ms.toFixed(1)} ms (measured from the shake)`
                : `Straightening pans · not enough shake to measure the sensor, using a typical ${est.ms} ms`}
      </p>
      {mode === 'auto' && !est && (
        <button type="button" className="btn btn--small" onClick={() => void startStabilizeAnalysis(clip.id)}>
          Analyze again
        </button>
      )}
    </div>
  )
}

export function StabilizeSection({ clip, project }: { clip: VideoClip; project: Project }) {
  const job = useStabilizeJobs((s) => s.jobs[clip.id])
  const st = clip.stabilization
  const level = st?.level ?? 'off'
  const media = project.media[clip.mediaId]
  const stale = level !== 'off' && !!st?.analysis && stabilizeNeedsAnalysis(clip, media)
  const corr = level !== 'off' && st?.analysis && st.analysis.frames > 1 ? correctionFor(st.analysis, level, readoutFrames(st)) : null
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
          <RollingShutterRow clip={clip} />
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
