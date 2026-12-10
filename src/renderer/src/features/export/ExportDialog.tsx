/**
 * Export dialog (Cmd+E): settings, queue with progress/ETA/cancel, and history.
 * Settings are remembered between exports (localStorage). The export renders a
 * snapshot of the project taken when you press Export, so you can keep editing.
 */
import { CheckCircle2, FolderOpen, Play, X, XCircle } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { clipEnd, projectDuration } from '@core/model/queries'
import { formatTimecode } from '@core/model/time'
import { timelineRange } from '@core/timeline/range'
import type { Project } from '@core/model/types'
import {
  AUDIO_CODECS_FOR,
  CODEC_LABELS,
  defaultExportSettings,
  EXPORT_FORMATS,
  formatEta,
  formatKind,
  FPS_PRESETS,
  footageFps,
  frameCountFor,
  normalizeSettings,
  RESOLUTION_PRESETS,
  SAMPLE_RATES,
  sizeForPreset,
  validateExportSettings,
  VIDEO_CODECS_FOR,
  type ExportFormat,
  type ExportJob,
  type ExportRange,
  type ExportSettings
} from '@shared/export'
import { api } from '../../platform/api'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { useExport } from './exportStore'
import './export.css'

const PREFS_KEY = 'creatorland.export.v1'
type RangeMode = 'all' | 'selection' | 'custom' | 'playhead' | 'marks'

function loadPrefs(): Partial<ExportSettings> {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<ExportSettings>
  } catch {
    return {}
  }
}
/** How the frame rate was chosen. Only "match source" is remembered; a fixed rate is per export. */
type FpsChoice = 'project' | 'source' | 'fixed'
const FPS_CHOICE_KEY = 'creatorland.export.fpsChoice'

function loadFpsChoice(): FpsChoice {
  try {
    return localStorage.getItem(FPS_CHOICE_KEY) === 'source' ? 'source' : 'project'
  } catch {
    return 'project'
  }
}

function savePrefs(s: ExportSettings, fpsChoice: FpsChoice): void {
  try {
    // Size/range/path/frame rate are per project; remember the rest. (Remembering
    // the frame rate exported a 30 fps project at 60 fps after one 60 fps export.)
    const { range: _r, outputPath: _o, width: _w, height: _h, fps: _f, ...rest } = s
    localStorage.setItem(PREFS_KEY, JSON.stringify(rest))
    localStorage.setItem(FPS_CHOICE_KEY, fpsChoice === 'source' ? 'source' : 'project')
  } catch {
    /* storage unavailable */
  }
}

function selectionRange(project: Project, ids: string[]): ExportRange | null {
  const clips = ids.map((id) => project.clips[id]).filter(Boolean)
  if (!clips.length) return null
  return { start: Math.min(...clips.map((c) => c.start)), end: Math.max(...clips.map(clipEnd)) }
}

function fmtBytes(n?: number): string {
  if (n == null) return ''
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

const secs = (us: number) => Math.round(us / 1000) / 1000

export function ExportDialog() {
  const open = useExport((s) => s.open)
  if (!open) return null
  return <ExportDialogBody />
}

function ExportDialogBody() {
  const { tab, setTab, hide, jobs, history, caps } = useExport()
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection.clipIds)
  const playhead = useEditor((s) => s.playhead)
  const duration = projectDuration(project)
  const selRange = selectionRange(project, selection)
  // Timeline In/Out (I / O): the default range when set.
  const marks = timelineRange(project)
  const defaultMode: RangeMode = marks ? 'marks' : selRange ? 'selection' : 'all'

  const sourceFps = footageFps(project)
  const [fpsChoice, setFpsChoice] = useState<FpsChoice>(() => (loadFpsChoice() === 'source' && sourceFps ? 'source' : 'project'))
  const [settings, setSettings] = useState<ExportSettings>(() => {
    const base = defaultExportSettings(project, { start: 0, end: Math.max(duration, 1) })
    const { fps: _ignored, ...prefs } = loadPrefs()
    const fps = fpsChoice === 'source' && sourceFps ? sourceFps : base.fps
    return normalizeSettings({ ...base, ...prefs, range: base.range, outputPath: '', width: base.width, height: base.height, fps })
  })
  const [rangeMode, setRangeMode] = useState<RangeMode>(defaultMode)
  const [custom, setCustom] = useState({ start: 0, end: secs(duration) })
  const [resPreset, setResPreset] = useState<string>('project')
  const [fileName, setFileName] = useState(project.name || 'Untitled')
  const [busy, setBusy] = useState(false)

  const kind = formatKind(settings.format)
  const patch = (p: Partial<ExportSettings>) => setSettings((s) => normalizeSettings({ ...s, ...p }))

  // Keep image exports on the playhead by default, video/audio on the whole project.
  useEffect(() => {
    if (kind === 'image' && settings.frameMode === 'single') setRangeMode('playhead')
    else if (rangeMode === 'playhead') setRangeMode(defaultMode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, settings.frameMode])

  const range: ExportRange = useMemo(() => {
    switch (rangeMode) {
      case 'selection':
        return selRange ?? { start: 0, end: duration }
      case 'marks':
        return marks ? { start: marks.in, end: marks.out } : { start: 0, end: duration }
      case 'custom':
        return { start: Math.round(custom.start * 1e6), end: Math.round(custom.end * 1e6) }
      case 'playhead': {
        const t = Math.min(playhead, Math.max(0, duration - 1))
        return { start: t, end: t + Math.round(1e6 / settings.fps) }
      }
      default:
        return { start: 0, end: duration }
    }
  }, [rangeMode, marks?.in, marks?.out, selRange?.start, selRange?.end, custom.start, custom.end, playhead, duration, settings.fps])

  const applyPreset = (id: string) => {
    setResPreset(id)
    const { width, height } = project.settings
    if (id === 'project') patch({ width, height })
    const preset = RESOLUTION_PRESETS.find((p) => p.id === id)
    if (preset) patch(sizeForPreset(width, height, preset.short))
  }
  useEffect(() => {
    if (resPreset !== 'custom') applyPreset(resPreset)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.settings.width, project.settings.height])

  const final = normalizeSettings({ ...settings, range })
  const problems = validateExportSettings({ ...final, outputPath: final.outputPath || 'x' })
  if (duration <= 0) problems.unshift('The timeline is empty')
  const frames = kind === 'audio' ? 0 : kind === 'image' && settings.frameMode === 'single' ? 1 : frameCountFor(range, settings.fps)
  const estMb =
    kind === 'video' && settings.rateControl === 'bitrate'
      ? (((settings.videoBitrateKbps + (settings.includeAudio ? settings.audioBitrateKbps : 0)) * 1000) / 8 / 1e6) * ((range.end - range.start) / 1e6)
      : null
  const hwName = settings.videoCodec === 'hevc' ? 'hevc_videotoolbox' : settings.videoCodec === 'prores' ? 'prores_videotoolbox' : 'h264_videotoolbox'
  const hwAvailable = !!caps?.hardware.includes(hwName)

  const start = async () => {
    if (problems.length) return toast(problems[0], 'error')
    setBusy(true)
    try {
      const out = await api.export.chooseOutput(fileName, settings.format)
      if (!out) return
      const snapshot = editorStore.getState().project
      const r = await api.export.start(snapshot, { ...final, outputPath: out })
      if (!r.ok) return toast(r.error, 'error')
      savePrefs(final, fpsChoice)
      toast(`Export queued: ${r.value.name}`, 'success')
      setTab('queue')
      void useExport.getState().refresh()
    } finally {
      setBusy(false)
    }
  }

  const activeCount = jobs.length
  return (
    <div className="export-backdrop" onMouseDown={(e) => e.target === e.currentTarget && hide()} data-testid="export-dialog">
      <div className="export-dialog" role="dialog" aria-label="Export" onKeyDown={(e) => e.key === 'Escape' && hide()}>
        <header className="export-dialog__header">
          <div className="export-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'settings'} className={tab === 'settings' ? 'is-active' : ''} onClick={() => setTab('settings')}>
              Export
            </button>
            <button role="tab" aria-selected={tab === 'queue'} className={tab === 'queue' ? 'is-active' : ''} onClick={() => setTab('queue')} data-testid="export-queue-tab">
              Queue{activeCount ? ` (${activeCount})` : ''} &amp; history
            </button>
          </div>
          <button className="export-close" aria-label="Close" onClick={hide}>
            <X size={16} />
          </button>
        </header>

        {tab === 'settings' ? (
          <div className="export-dialog__body">
            <section className="export-section">
              <label className="export-row">
                <span>File name</span>
                <input value={fileName} onChange={(e) => setFileName(e.target.value)} data-testid="export-name" />
              </label>
              <label className="export-row">
                <span>Format</span>
                <select value={settings.format} onChange={(e) => patch({ format: e.target.value as ExportFormat })} data-testid="export-format">
                  {EXPORT_FORMATS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            {kind !== 'audio' && (
              <section className="export-section">
                <h4>{kind === 'image' ? 'Image' : 'Video'}</h4>
                {kind === 'video' && (
                  <>
                    <label className="export-row">
                      <span>Codec</span>
                      <select value={settings.videoCodec} onChange={(e) => patch({ videoCodec: e.target.value as ExportSettings['videoCodec'] })} data-testid="export-codec">
                        {VIDEO_CODECS_FOR[settings.format as 'mp4' | 'mov' | 'webm'].map((c) => (
                          <option key={c} value={c}>
                            {CODEC_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {settings.videoCodec !== 'vp9' && (
                      <label className="export-row export-row--check">
                        <span>Hardware encoding</span>
                        <input type="checkbox" checked={settings.hardware} onChange={(e) => patch({ hardware: e.target.checked })} />
                        <em className={hwAvailable ? 'is-ok' : ''}>{caps ? (hwAvailable ? 'VideoToolbox available' : 'Not available on this computer, software encoder will be used') : 'Checking…'}</em>
                      </label>
                    )}
                    {settings.videoCodec === 'prores' && (
                      <label className="export-row">
                        <span>ProRes profile</span>
                        <select value={settings.proresProfile} onChange={(e) => patch({ proresProfile: e.target.value as ExportSettings['proresProfile'] })}>
                          <option value="proxy">422 Proxy</option>
                          <option value="lt">422 LT</option>
                          <option value="standard">422</option>
                          <option value="hq">422 HQ</option>
                          <option value="4444">4444</option>
                        </select>
                      </label>
                    )}
                  </>
                )}
                <label className="export-row">
                  <span>Resolution</span>
                  <select value={resPreset} onChange={(e) => applyPreset(e.target.value)} data-testid="export-resolution">
                    <option value="project">
                      Project ({project.settings.width}×{project.settings.height})
                    </option>
                    {RESOLUTION_PRESETS.map((p) => {
                      const sz = sizeForPreset(project.settings.width, project.settings.height, p.short)
                      return (
                        <option key={p.id} value={p.id}>
                          {p.label} ({sz.width}×{sz.height})
                        </option>
                      )
                    })}
                    <option value="custom">Custom…</option>
                  </select>
                </label>
                {resPreset === 'custom' && (
                  <div className="export-row">
                    <span>Size</span>
                    <input type="number" min={16} max={8192} value={settings.width} onChange={(e) => setSettings((s) => ({ ...s, width: Number(e.target.value) }))} onBlur={() => patch({})} aria-label="Width" />
                    ×
                    <input type="number" min={16} max={8192} value={settings.height} onChange={(e) => setSettings((s) => ({ ...s, height: Number(e.target.value) }))} onBlur={() => patch({})} aria-label="Height" />
                  </div>
                )}
                {(kind === 'video' || settings.frameMode === 'sequence') && (
                  <FpsField
                    value={settings.fps}
                    choice={fpsChoice}
                    projectFps={project.settings.fps}
                    sourceFps={sourceFps}
                    onChange={(fps, choice) => {
                      setFpsChoice(choice)
                      patch({ fps })
                    }}
                  />
                )}
                {kind === 'video' && (
                  <>
                    <label className="export-row">
                      <span>Rate control</span>
                      <select value={settings.rateControl} onChange={(e) => patch({ rateControl: e.target.value as ExportSettings['rateControl'] })} disabled={settings.videoCodec === 'prores'}>
                        <option value="quality">Constant quality</option>
                        <option value="bitrate">Target bitrate</option>
                      </select>
                    </label>
                    {settings.videoCodec !== 'prores' &&
                      (settings.rateControl === 'quality' ? (
                        <label className="export-row">
                          <span>Quality</span>
                          <select value={settings.quality} onChange={(e) => patch({ quality: e.target.value as ExportSettings['quality'] })} data-testid="export-quality">
                            <option value="best">Best (largest file)</option>
                            <option value="high">High</option>
                            <option value="medium">Medium</option>
                            <option value="low">Low (smallest file)</option>
                          </select>
                        </label>
                      ) : (
                        <label className="export-row">
                          <span>Bitrate</span>
                          <input type="number" min={100} step={500} value={settings.videoBitrateKbps} onChange={(e) => patch({ videoBitrateKbps: Number(e.target.value) })} />
                          <em>kbit/s{estMb != null ? ` · ≈ ${estMb.toFixed(1)} MB` : ''}</em>
                        </label>
                      ))}
                    {!(settings.hardware && hwAvailable) && settings.videoCodec !== 'prores' && (
                      <label className="export-row">
                        <span>Encoder speed</span>
                        <select value={settings.encoderSpeed} onChange={(e) => patch({ encoderSpeed: e.target.value as ExportSettings['encoderSpeed'] })}>
                          <option value="fast">Fast</option>
                          <option value="balanced">Balanced</option>
                          <option value="quality">Smaller file (slower)</option>
                        </select>
                      </label>
                    )}
                  </>
                )}
                {kind === 'image' && (
                  <>
                    <label className="export-row">
                      <span>Frames</span>
                      <select value={settings.frameMode} onChange={(e) => patch({ frameMode: e.target.value as ExportSettings['frameMode'] })} data-testid="export-frame-mode">
                        <option value="single">Current frame (playhead)</option>
                        <option value="sequence">Image sequence (every frame)</option>
                      </select>
                    </label>
                    {settings.format === 'jpg' && (
                      <label className="export-row">
                        <span>JPG quality</span>
                        <input type="range" min={1} max={100} value={settings.jpgQuality} onChange={(e) => patch({ jpgQuality: Number(e.target.value) })} />
                        <em>{settings.jpgQuality}</em>
                      </label>
                    )}
                  </>
                )}
              </section>
            )}

            {kind !== 'image' && (
              <section className="export-section">
                <h4>Audio</h4>
                {kind === 'video' && (
                  <label className="export-row export-row--check">
                    <span>Include audio</span>
                    <input type="checkbox" checked={settings.includeAudio} onChange={(e) => patch({ includeAudio: e.target.checked })} data-testid="export-include-audio" />
                  </label>
                )}
                {(kind === 'audio' || settings.includeAudio) && (
                  <>
                    {kind === 'video' && AUDIO_CODECS_FOR[settings.format as 'mp4' | 'mov' | 'webm'].length > 1 && (
                      <label className="export-row">
                        <span>Codec</span>
                        <select value={settings.audioCodec} onChange={(e) => patch({ audioCodec: e.target.value as ExportSettings['audioCodec'] })}>
                          {AUDIO_CODECS_FOR[settings.format as 'mp4' | 'mov' | 'webm'].map((c) => (
                            <option key={c} value={c}>
                              {CODEC_LABELS[c]}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {settings.audioCodec !== 'pcm' ? (
                      <label className="export-row">
                        <span>Bitrate</span>
                        <select value={settings.audioBitrateKbps} onChange={(e) => patch({ audioBitrateKbps: Number(e.target.value) })}>
                          {[96, 128, 160, 192, 256, 320].map((b) => (
                            <option key={b} value={b}>
                              {b} kbit/s
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <label className="export-row">
                        <span>Bit depth</span>
                        <select value={settings.bitDepth} onChange={(e) => patch({ bitDepth: Number(e.target.value) as 16 | 24 })}>
                          <option value={16}>16-bit</option>
                          <option value={24}>24-bit</option>
                        </select>
                      </label>
                    )}
                    <label className="export-row">
                      <span>Sample rate</span>
                      <select value={settings.sampleRate} onChange={(e) => patch({ sampleRate: Number(e.target.value) })} data-testid="export-sample-rate">
                        {SAMPLE_RATES.filter((r) => !(settings.audioCodec === 'opus' && r !== 48000) && !(settings.format === 'mp3' && r > 48000)).map((r) => (
                          <option key={r} value={r}>
                            {r / 1000} kHz
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="export-row">
                      <span>Channels</span>
                      <select value={settings.channels} onChange={(e) => patch({ channels: Number(e.target.value) as 1 | 2 })}>
                        <option value={2}>Stereo</option>
                        <option value={1}>Mono</option>
                      </select>
                    </label>
                  </>
                )}
              </section>
            )}

            <section className="export-section">
              <h4>Range</h4>
              <div className="export-row">
                <span>Export</span>
                <select value={rangeMode} onChange={(e) => setRangeMode(e.target.value as RangeMode)} data-testid="export-range">
                  {kind === 'image' && settings.frameMode === 'single' ? (
                    <option value="playhead">Frame at playhead ({formatTimecode(playhead, project.settings.fps)})</option>
                  ) : (
                    <>
                      <option value="all">Whole project</option>
                      <option value="marks" disabled={!marks}>
                        In/Out range{marks ? ` (${formatTimecode(marks.in, project.settings.fps)} → ${formatTimecode(marks.out, project.settings.fps)})` : ' (set with I / O)'}
                      </option>
                      <option value="selection" disabled={!selRange}>
                        Selected clips
                      </option>
                      <option value="custom">Custom in/out</option>
                    </>
                  )}
                </select>
              </div>
              {rangeMode === 'custom' && (
                <div className="export-row">
                  <span>In / out (s)</span>
                  <input type="number" min={0} step={0.1} value={custom.start} onChange={(e) => setCustom((c) => ({ ...c, start: Number(e.target.value) }))} aria-label="Range start" data-testid="export-range-start" />
                  –
                  <input type="number" min={0} step={0.1} value={custom.end} onChange={(e) => setCustom((c) => ({ ...c, end: Number(e.target.value) }))} aria-label="Range end" data-testid="export-range-end" />
                </div>
              )}
              <p className="export-summary">
                {formatTimecode(range.start, project.settings.fps)} → {formatTimecode(range.end, project.settings.fps)}
                {kind !== 'audio' && ` · ${frames} frame${frames === 1 ? '' : 's'}`} · no watermark
              </p>
            </section>

            {problems.length > 0 && <p className="export-problem">{problems[0]}</p>}
            <footer className="export-dialog__footer">
              <button className="btn" onClick={hide}>
                Close
              </button>
              <button className="btn btn--primary" onClick={() => void start()} disabled={busy || problems.length > 0} data-testid="export-start">
                <Play size={13} /> {jobs.length ? 'Add to queue…' : 'Export…'}
              </button>
            </footer>
          </div>
        ) : (
          <ExportQueue jobs={jobs} history={history} />
        )}
      </div>
    </div>
  )
}

function FpsField({
  value,
  choice,
  projectFps,
  sourceFps,
  onChange
}: {
  value: number
  choice: FpsChoice
  projectFps: number
  sourceFps: number | null
  onChange: (fps: number, choice: FpsChoice) => void
}) {
  const [customMode, setCustomMode] = useState(choice === 'fixed' && !FPS_PRESETS.includes(value))
  const selected = customMode ? 'custom' : choice === 'fixed' ? String(value) : choice
  return (
    <label className="export-row">
      <span>Frame rate</span>
      <select
        value={selected}
        onChange={(e) => {
          const v = e.target.value
          setCustomMode(v === 'custom')
          if (v === 'custom') onChange(value, 'fixed')
          else if (v === 'project') onChange(projectFps, 'project')
          else if (v === 'source' && sourceFps) onChange(sourceFps, 'source')
          else onChange(Number(v), 'fixed')
        }}
        data-testid="export-fps"
      >
        <option value="project">Project ({projectFps} fps)</option>
        {sourceFps != null && <option value="source">Match source ({sourceFps} fps)</option>}
        {FPS_PRESETS.map((f) => (
          <option key={f} value={String(f)}>
            {f} fps
          </option>
        ))}
        <option value="custom">Custom…</option>
      </select>
      {customMode && <input type="number" min={1} max={240} step={0.001} value={value} onChange={(e) => onChange(Number(e.target.value), 'fixed')} aria-label="Custom frame rate" />}
    </label>
  )
}

function JobRow({ job }: { job: ExportJob }) {
  const active = !['done', 'failed', 'cancelled'].includes(job.state)
  const pct = Math.round(job.progress * 100)
  return (
    <li className={`export-job export-job--${job.state}`} data-testid="export-job" data-state={job.state}>
      <div className="export-job__head">
        {job.state === 'done' ? <CheckCircle2 size={14} className="is-ok" /> : job.state === 'failed' ? <XCircle size={14} className="is-bad" /> : null}
        <strong title={job.outputPath}>{job.name}</strong>
        <span className="export-job__state">{job.state === 'rendering' ? `${pct}%` : job.state}</span>
      </div>
      <div className="export-job__summary">{job.summary}</div>
      {active && (
        <>
          <div className="export-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${pct}%` }} />
          </div>
          <div className="export-job__meta">
            {job.framesTotal > 0 && (
              <span>
                Frame {job.framesDone}/{job.framesTotal}
              </span>
            )}
            {job.renderFps != null && <span>{job.renderFps.toFixed(1)} fps</span>}
            <span>ETA {formatEta(job.etaSec)}</span>
            <button className="btn btn--small" onClick={() => void api.export.cancel(job.id)} data-testid="export-cancel">
              Cancel
            </button>
          </div>
        </>
      )}
      {!active && (
        <div className="export-job__meta">
          {job.finishedAt && <span>{new Date(job.finishedAt).toLocaleString()}</span>}
          {job.fileSize != null && <span>{fmtBytes(job.fileSize)}</span>}
          {job.startedAt && job.finishedAt && job.state === 'done' && <span>took {formatEta((job.finishedAt - job.startedAt) / 1000)}</span>}
          {job.state === 'done' && job.outputFiles[0] && (
            <>
              <button className="btn btn--small" onClick={() => void api.export.reveal(job.outputFiles[0])}>
                <FolderOpen size={12} /> Show in Finder
              </button>
              <button className="btn btn--small" onClick={() => void api.export.open(job.outputFiles[0])}>
                Open
              </button>
            </>
          )}
        </div>
      )}
      {job.error && <div className="export-job__error">{job.error}</div>}
      {job.notes.map((n) => (
        <div key={n} className="export-job__note">
          {n}
        </div>
      ))}
    </li>
  )
}

function ExportQueue({ jobs, history }: { jobs: ExportJob[]; history: ExportJob[] }) {
  return (
    <div className="export-dialog__body export-queue">
      <h4>In progress</h4>
      {jobs.length === 0 ? (
        <p className="export-empty">No exports running.</p>
      ) : (
        <>
          <ul>{jobs.map((j) => <JobRow key={j.id} job={j} />)}</ul>
          <p className="export-empty" data-testid="export-background-note">
            You can close this dialog, switch apps or minimize CreatorLand while exporting. Your Mac won&apos;t go to sleep until the export finishes (closing a laptop lid still pauses it).
          </p>
        </>
      )}
      <div className="export-queue__history-head">
        <h4>History</h4>
        {history.length > 0 && (
          <button className="btn btn--small" onClick={() => void api.export.clearHistory().then(() => useExport.getState().refresh())}>
            Clear history
          </button>
        )}
      </div>
      {history.length === 0 ? <p className="export-empty">Finished exports appear here.</p> : <ul>{history.map((j) => <JobRow key={j.id} job={j} />)}</ul>}
    </div>
  )
}
