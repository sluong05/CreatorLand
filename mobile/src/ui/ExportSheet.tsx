import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { snapProjectFps } from '@core/composition/matchFirstClip'
import { editorStore } from '@renderer/state/editor'
import { exportProject, exportSize, type ExportResolution, type ExportResult } from '../exportVideo'
import { isNativeApp } from '../platform/native'

type Phase = { kind: 'setup' } | { kind: 'running'; progress: number } | { kind: 'done'; result: ExportResult; url: string | null } | { kind: 'error'; message: string }

const FPS_CHOICES = [24, 25, 30, 50, 60]

export function ExportSheet({ onClose }: { onClose: () => void }) {
  const project = editorStore.getState().project
  const projectFps = snapProjectFps(project.settings.fps) ?? 30
  const [resolution, setResolution] = useState<ExportResolution>(1080)
  const [fps, setFps] = useState<number>(FPS_CHOICES.includes(Math.round(projectFps)) ? Math.round(projectFps) : 30)
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' })
  const abort = useRef<AbortController | null>(null)
  const size = exportSize(project, resolution)

  const start = async () => {
    editorStore.getState().setPlaying(false)
    const ctl = new AbortController()
    abort.current = ctl
    setPhase({ kind: 'running', progress: 0 })
    let last = 0
    try {
      const result = await exportProject(editorStore.getState().project, {
        resolution,
        fps,
        signal: ctl.signal,
        onProgress: (f) => {
          // Re-render at most every 1 %.
          if (f - last >= 0.01 || f === 1) {
            last = f
            setPhase({ kind: 'running', progress: f })
          }
        }
      })
      const url = result.bytes ? URL.createObjectURL(new Blob([result.bytes], { type: 'video/mp4' })) : null
      ;(window as unknown as { __clmExport?: unknown }).__clmExport = { ...result, bytes: result.bytes?.byteLength ?? 0, url }
      setPhase({ kind: 'done', result, url })
    } catch (e) {
      const message = e instanceof DOMException && e.name === 'AbortError' ? 'Export cancelled' : e instanceof Error ? e.message : String(e)
      ;(window as unknown as { __clmExport?: unknown }).__clmExport = { error: message }
      setPhase({ kind: 'error', message })
    }
  }

  const busy = phase.kind === 'running'
  return (
    <div className="m-sheet-backdrop" onClick={() => !busy && onClose()}>
      <div className="m-sheet" onClick={(e) => e.stopPropagation()} data-testid="m-export-sheet">
        <div className="m-sheet__head">
          <h3 className="m-sheet__title">Export</h3>
          {!busy && (
            <button type="button" className="m-icon-btn" aria-label="Close" onClick={onClose}>
              <X size={20} />
            </button>
          )}
        </div>

        {phase.kind === 'setup' && (
          <>
            <div className="m-field">
              <span className="m-field__label">Resolution</span>
              <div className="m-chips">
                {([720, 1080, 2160] as const).map((r) => (
                  <button key={r} type="button" data-testid={`m-res-${r}`} className={`m-chip${r === resolution ? ' m-chip--on' : ''}`} onClick={() => setResolution(r)}>
                    {r === 2160 ? '4K' : `${r}p`}
                  </button>
                ))}
              </div>
            </div>
            <div className="m-field">
              <span className="m-field__label">Frame rate</span>
              <div className="m-chips">
                {FPS_CHOICES.map((f) => (
                  <button key={f} type="button" className={`m-chip${f === fps ? ' m-chip--on' : ''}`} onClick={() => setFps(f)}>
                    {f}
                  </button>
                ))}
              </div>
            </div>
            <p className="m-note">
              {size.width}×{size.height}, MP4 (H.264). {isNativeApp ? 'Saved to your Photos.' : 'Downloaded as a file.'}
            </p>
            <button type="button" className="m-primary" onClick={() => void start()} data-testid="m-export-start">
              Export
            </button>
          </>
        )}

        {phase.kind === 'running' && (
          <>
            <div className="m-progress" role="progressbar" aria-valuenow={Math.round(phase.progress * 100)}>
              <div className="m-progress__bar" style={{ width: `${phase.progress * 100}%` }} />
            </div>
            <p className="m-note">Exporting… {Math.round(phase.progress * 100)}%. Keep the app open.</p>
            <button type="button" className="m-secondary" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </>
        )}

        {phase.kind === 'done' && (
          <>
            <p className="m-note m-note--ok" data-testid="m-export-done">
              {isNativeApp ? 'Saved to Photos.' : 'Done.'} {phase.result.width}×{phase.result.height}, {phase.result.frames} frames in {phase.result.seconds.toFixed(1)} s.
            </p>
            {phase.url && (
              <a className="m-primary" href={phase.url} download={`${project.name}.mp4`}>
                Download
              </a>
            )}
            <button type="button" className="m-secondary" onClick={onClose}>
              Back to editing
            </button>
          </>
        )}

        {phase.kind === 'error' && (
          <>
            <p className="m-note m-note--error">{phase.message}</p>
            <button type="button" className="m-secondary" onClick={() => setPhase({ kind: 'setup' })}>
              Try again
            </button>
          </>
        )}
      </div>
    </div>
  )
}
