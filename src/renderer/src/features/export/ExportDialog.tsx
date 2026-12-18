/**
 * Export dialog (Cmd+E): settings, queue with progress/ETA/cancel, and history.
 * Settings are remembered between exports (localStorage). The export renders a
 * snapshot of the project taken when you press Export, so you can keep editing.
 */
import { AlertTriangle, CheckCircle2, FolderOpen, Info, Play, Save, Trash2, X, XCircle } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { clipEnd, projectDuration } from '@core/model/queries'
import { rootView } from '@core/timeline/compound'
import { formatTimecode } from '@core/model/time'
import { timelineRange } from '@core/timeline/range'
import type { MediaAsset, Project } from '@core/model/types'
import { mediaUsedInRange } from '@core/media/library'
import { applyExportPreset, BUILT_IN_EXPORT_PRESETS, resolutionChoiceFor, SOCIAL_TARGETS, socialFps, socialTarget, type ExportPreset, type SocialPlatform } from '@shared/exportPresets'
import { fitCaptionsForPlatform, socialChecks } from './socialChecks'
import {
  AUDIO_CODECS_FOR,
  CODEC_LABELS,
  defaultExportSettings,
  EXPORT_FORMATS,
  LOUDNESS_TARGETS,
  formatEta,
  formatKind,
  FPS_PRESETS,
  footageFps,
  frameCountFor,
  GIF_DEFAULT_FPS,
  GIF_SIZE_PRESETS,
  normalizeSettings,
  supportsAlpha,
  supportsCover,
  supportsCoverSidecar,
  RESOLUTION_PRESETS,
  SAMPLE_RATES,
  sizeForPreset,
  validateExportSettings,
  estimateSizeBytes,
  supportsChapters,
  videoCodecsFor,
  type CompanionAudioFormat,
  type ExportFormat,
  type ExportJob,
  type ExportRange,
  type ExportSettings
} from '@shared/export'
import { api } from '../../platform/api'
import { editorStore, useEditor } from '../../state/editor'
import { toast } from '../../state/ui'
import { useExport } from './exportStore'
import { findPreset, useExportPresets } from './presetStore'
import { usePrefs } from '../settings/appPrefs'
import { findMissingInFolder, relinkOne } from '../library/relink'
import { syncProjectCover } from '../cover/renderCover'
import { COVER_DIALOG_EVENT } from '../../app/commands'
import { awaitDerivedVideos } from '../library/mediaJobs'
import { missingDerived } from '@core/media/derivedVideo'
import './export.css'
import { chapterListText, chaptersFromMarkers, clipItems, markerItems, type ExportItem } from '@core/export/batchAndChapters'
import { CAPTION_EXPORT_FORMATS, cuesInRange, serializeCaptions, type CaptionExportFormat } from '@core/text/subtitleFormats'
import { normalizeCues, subtitleCuesFromTrack, subtitleTracks } from '@core/text/subtitles'
import { CAPTION_EXPORT_MODES, softSubtitleExport, type CaptionExportMode } from '@core/text/softSubtitles'
import { supportsSoftSubtitles } from '@shared/export'

/** TX-052: write the project's captions next to the exported video (same name, .srt/.vtt/.txt). */
async function writeCaptionSidecar(p: Project, videoPath: string, format: CaptionExportFormat, range: { start: number; end: number }): Promise<void> {
  // The top-most visible caption track with captions in the range (tracks are top-first).
  const cues =
    subtitleTracks(p)
      .filter((t) => !t.hidden)
      .map((t) => normalizeCues(cuesInRange(subtitleCuesFromTrack(p, t.id), range)))
      .find((c) => c.length) ?? []
  if (!cues.length) return toast('No captions in the exported range, so no captions file was written', 'info')
  const r = await api.text.writeCaptionSidecar(videoPath, format, serializeCaptions(format, cues))
  if (r.ok) toast(`Captions saved: ${r.value.split(/[\\/]/).pop()}`, 'success')
  else toast(`Captions file not written: ${r.error}`, 'error')
}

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
    const { range: _r, outputPath: _o, width: _w, height: _h, fps: _f, coverImagePath: _c, chapters: _ch, title: _t, metadataFile: _m, ...rest } = s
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
  // Exports always render the whole project (root timeline), also while a compound clip is open.
  const liveProject = useEditor((s) => s.project)
  const project = useMemo(() => rootView(liveProject), [liveProject])
  const selection = useEditor((s) => s.selection.clipIds)
  const playhead = useEditor((s) => s.playhead)
  const duration = projectDuration(project)
  const selRange = selectionRange(project, selection)
  // Timeline In/Out (I / O): the default range when set.
  const marks = timelineRange(project)
  const defaultMode: RangeMode = marks ? 'marks' : selRange ? 'selection' : 'all'

  const sourceFps = footageFps(project)
  // The preset Settings > Export says to start with ('last' = remembered settings).
  const [initialPreset] = useState<ExportPreset | null>(() => {
    // "Export for Reels / TikTok" (File menu) asks for its preset.
    const requested = useExport.getState().presetRequest
    if (requested && findPreset(requested)) return findPreset(requested)!
    const id = usePrefs.getState().exportDefaultPreset
    return id === 'last' ? null : (findPreset(id) ?? null)
  })
  const [presetId, setPresetId] = useState<string>(initialPreset?.id ?? '')
  /** Progress text while derived renders (noise reduction, optical flow) finish before an export. */
  const [preparing, setPreparing] = useState<string | null>(null)
  const [fpsChoice, setFpsChoice] = useState<FpsChoice>(() =>
    initialPreset?.platform ? (sourceFps && sourceFps > project.settings.fps ? (socialFps(sourceFps) === sourceFps ? 'source' : 'fixed') : 'project') : initialPreset ? (initialPreset.fps === 'project' ? 'project' : 'fixed') : loadFpsChoice() === 'source' && sourceFps ? 'source' : 'project'
  )
  const [settings, setSettings] = useState<ExportSettings>(() => {
    const base = defaultExportSettings(project, { start: 0, end: Math.max(duration, 1) })
    const { fps: _ignored, ...prefs } = loadPrefs()
    const fps = fpsChoice === 'source' && sourceFps ? sourceFps : base.fps
    const remembered = normalizeSettings({ ...base, ...prefs, range: base.range, outputPath: '', width: base.width, height: base.height, fps, alpha: project.settings.background.type === 'transparent', hardware: usePrefs.getState().hardwareEncoding })
    return initialPreset ? applyExportPreset(remembered, initialPreset, presetBasis(initialPreset)) : remembered
  })
  /** Upload target picked with the Reels / TikTok presets: adds its checks until another preset is chosen. */
  const [platform, setPlatform] = useState<SocialPlatform | null>(initialPreset?.platform ?? null)
  const userPresets = useExportPresets((s) => s.user)
  const [savingPreset, setSavingPreset] = useState<string | null>(null)
  /** Offline media found when Export was pressed (asks before exporting anyway). */
  const [offline, setOffline] = useState<MediaAsset[] | null>(null)
  const [rangeMode, setRangeMode] = useState<RangeMode>(initialPreset?.platform ? (marks ? 'marks' : 'all') : defaultMode)
  const [custom, setCustom] = useState({ start: 0, end: secs(duration) })
  const [resPreset, setResPreset] = useState<string>(() => (initialPreset ? resolutionChoiceFor(initialPreset) : 'project'))
  const [fileName, setFileName] = useState(project.name || 'Untitled')
  const [busy, setBusy] = useState(false)
  const [captionsOut, setCaptionsOut] = useState<CaptionExportFormat | null>(null)
  const [captionMode, setCaptionMode] = useState<CaptionExportMode>('burned')
  const hasCaptions = subtitleTracks(project).some((t) => subtitleCuesFromTrack(project, t.id).length > 0)
  /** Cover (project.cover): embed in MP4 / save next to the video. */
  const [embedCover, setEmbedCover] = useState(true)
  const [coverSidecar, setCoverSidecar] = useState(false)
  /** EX-025 chapters from markers; EX-031 one file per selected clip / marker section. */
  const [chaptersOn, setChaptersOn] = useState(true)
  const [batch, setBatch] = useState<'none' | 'clips' | 'markers'>('none')

  /** Platform presets keep the footage's frame rate when it is faster than the project (59.94 fps phone clips stay smooth; capped at 60). */
  function presetBasis(preset: ExportPreset) {
    return preset.platform && sourceFps && sourceFps > project.settings.fps ? { ...project.settings, fps: sourceFps } : project.settings
  }
  const kind = formatKind(settings.format)
  const patch = (p: Partial<ExportSettings>) => {
    setPresetId('')
    setSettings((s) => normalizeSettings({ ...s, ...p }))
  }
  const choosePreset = (id: string) => {
    const preset = findPreset(id)
    setPresetId(preset ? id : '')
    setPlatform(preset?.platform ?? null)
    if (!preset) return
    const next = applyExportPreset(settings, preset, presetBasis(preset))
    setSettings(next)
    setResPreset(resolutionChoiceFor(preset))
    if (preset.platform) {
      // Platforms ignore subtitle tracks: captions go into the picture. Cover goes in as the thumbnail.
      setCaptionMode('burned')
      setEmbedCover(true)
      setBatch('none')
      // The whole video (or In/Out), not just the selected clip.
      setRangeMode(marks ? 'marks' : 'all')
      setFpsChoice(next.fps === project.settings.fps ? 'project' : next.fps === sourceFps ? 'source' : 'fixed')
    } else setFpsChoice(preset.fps === 'project' ? 'project' : 'fixed')
  }
  // The File menu can ask for a preset while the dialog is already open.
  const presetRequest = useExport((s) => s.presetRequest)
  useEffect(() => {
    if (!presetRequest) return
    const id = useExport.getState().takePresetRequest()
    if (id && id !== presetId) choosePreset(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetRequest])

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
    if (id.startsWith('gif-')) {
      setSettings((s) => normalizeSettings({ ...s, ...sizeForPreset(width, height, Number(id.slice(4))) }))
      return
    }
    const size = id === 'project' ? { width, height } : RESOLUTION_PRESETS.find((p) => p.id === id)
    if (size) setSettings((s) => normalizeSettings({ ...s, ...('short' in size ? sizeForPreset(width, height, size.short) : size) }))
  }
  useEffect(() => {
    if (resPreset !== 'custom') applyPreset(resPreset)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.settings.width, project.settings.height])

  const chapters = chaptersOn && batch === 'none' && supportsChapters(settings.format) ? chaptersFromMarkers(project.markers, range) : []
  const batchItems: ExportItem[] = batch === 'clips' ? clipItems(project, selection) : batch === 'markers' ? markerItems(project.markers, range) : []
  const final = normalizeSettings({ ...settings, range, title: project.name || undefined, chapters: chapters.length ? chapters : undefined })
  const estBytes = estimateSizeBytes(final)
  const problems = validateExportSettings({ ...final, outputPath: final.outputPath || 'x' })
  if (duration <= 0) problems.unshift('The timeline is empty')
  const frames = kind === 'audio' ? 0 : kind === 'image' && settings.frameMode === 'single' ? 1 : frameCountFor(range, settings.fps)
  const estMb =
    kind === 'video' && settings.rateControl === 'bitrate'
      ? (((settings.videoBitrateKbps + (settings.includeAudio ? settings.audioBitrateKbps : 0)) * 1000) / 8 / 1e6) * ((range.end - range.start) / 1e6)
      : null
  const target = platform && kind === 'video' ? socialTarget(platform) : undefined
  const checks = target ? socialChecks(project, final, target.id, { captionMode, estimatedBytes: estBytes }) : []
  const hwName = settings.videoCodec === 'hevc' ? 'hevc_videotoolbox' : settings.videoCodec === 'prores' ? 'prores_videotoolbox' : 'h264_videotoolbox'
  const hwAvailable = !!caps?.hardware.includes(hwName)

  const start = async (opts: { allowOffline?: boolean } = {}) => {
    if (problems.length) return toast(problems[0], 'error')
    setBusy(true)
    try {
      if (!opts.allowOffline) {
        // Offline media would export as black frames / silence: say so first.
        const st = editorStore.getState()
        const used = mediaUsedInRange(st.project, range)
        const status = used.length ? await api.media.checkFiles(used.map((m) => ({ path: m.path, fileSize: m.fileSize }))) : []
        const gone = used.filter((m, i) => m.missing || status[i] === 'missing')
        for (const m of gone) if (!m.missing) st.patchMedia(m.id, { missing: true })
        if (gone.length) {
          setOffline(gone)
          return
        }
      }
      setOffline(null)
      const out = await api.export.chooseOutput(fileName, settings.format)
      if (!out) return
      // Noise reduction / optical-flow clips export from their cached renders: finish those first.
      if (missingDerived(rootView(editorStore.getState().project)).length) {
        setPreparing('Preparing…')
        const ok = await awaitDerivedVideos(rootView(editorStore.getState().project), (f, label) => setPreparing(`${label}: ${Math.round(f * 100)}%`))
        setPreparing(null)
        if (!ok) return toast('A noise reduction or smooth slow-mo render failed or was cancelled, so the export did not start', 'error')
      }
      let snapshot = rootView(editorStore.getState().project)
      // TX-053: captions as a subtitle stream (and not burned in, for "soft only").
      let softSubtitles: string | undefined
      if (kind === 'video' && captionMode !== 'burned' && supportsSoftSubtitles(final.format)) {
        const soft = softSubtitleExport(snapshot, range, captionMode)
        snapshot = soft.project
        softSubtitles = soft.srt ?? undefined
        if (!soft.srt) toast('No captions in the exported range, so the video has no subtitle track', 'info')
      }
      let coverImagePath: string | undefined
      const wantCover = !!snapshot.cover && ((embedCover && supportsCover(final.format)) || (coverSidecar && supportsCoverSidecar(final.format)))
      if (wantCover) coverImagePath = (await syncProjectCover(snapshot).catch(() => null)) ?? undefined
      if (batch !== 'none') {
        if (!batchItems.length) return toast(batch === 'clips' ? 'Select the clips to export' : 'Add markers inside the range first', 'error')
        const rb = await api.export.startBatch(snapshot, { ...final, outputPath: out, coverImagePath, coverSidecar: wantCover && coverSidecar }, batchItems)
        if (!rb.ok) return toast(rb.error, 'error')
        savePrefs(final, fpsChoice)
        void useExport.getState().refresh()
        backToEditing(`${rb.value.length} exports queued`)
        return
      }
      const r = await api.export.start(snapshot, { ...final, outputPath: out, coverImagePath, coverSidecar: wantCover && coverSidecar, ...(softSubtitles ? { softSubtitles } : {}) })
      if (!r.ok) return toast(r.error, 'error')
      if (captionsOut && kind === 'video') void writeCaptionSidecar(snapshot, out, captionsOut, range)
      savePrefs(final, fpsChoice)
      void useExport.getState().refresh()
      backToEditing(`Exporting ${r.value.name}`)
    } finally {
      setBusy(false)
    }
  }

  /**
   * The export runs in its own hidden window from a snapshot taken just now, so
   * the dialog gets out of the way: back to the editor, progress on the toolbar
   * chip (which opens the queue), a notification when it ends.
   */
  const backToEditing = (what: string) => {
    toast(`${what} in the background. Keep editing: progress is on the Exporting chip, and you'll be told when it's done.`, 'success')
    hide()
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
              <div className="export-row export-platforms" role="group" aria-label="Export for">
                <span>Export for</span>
                {SOCIAL_TARGETS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`btn btn--small${platform === t.id ? ' is-active' : ''}`}
                    aria-pressed={platform === t.id}
                    data-testid={`export-platform-${t.id}`}
                    onClick={() => choosePreset(platform === t.id ? '' : t.presetId)}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
              <div className="export-row">
                <span>Preset</span>
                <select value={presetId} onChange={(e) => choosePreset(e.target.value)} data-testid="export-preset" aria-label="Export preset">
                  <option value="">Custom (current settings)</option>
                  <optgroup label="Built-in">
                    {BUILT_IN_EXPORT_PRESETS.map((x) => (
                      <option key={x.id} value={x.id} title={x.description}>
                        {x.name}
                      </option>
                    ))}
                  </optgroup>
                  {userPresets.length > 0 && (
                    <optgroup label="Your presets">
                      {userPresets.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {presetId.startsWith('user:') ? (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Delete this preset"
                    data-tooltip="Delete this preset"
                    data-testid="export-preset-delete"
                    onClick={() => {
                      useExportPresets.getState().remove(presetId)
                      setPresetId('')
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                ) : (
                  <button type="button" className="icon-btn" aria-label="Save current settings as a preset" data-tooltip="Save current settings as a preset" data-testid="export-preset-save" onClick={() => setSavingPreset('')}>
                    <Save size={13} />
                  </button>
                )}
              </div>
              {presetId && findPreset(presetId)?.description && <p className="export-summary">{findPreset(presetId)?.description}</p>}
              {target && (
                <div className="export-checks" data-testid="export-social-checks" data-platform={target.id}>
                  <h4>Ready for {target.name}?</h4>
                  <ul>
                    {checks.map((c) => (
                      <li key={c.id} className={`is-${c.level}`} data-check={c.id} data-level={c.level}>
                        {c.level === 'ok' ? <CheckCircle2 size={13} /> : c.level === 'info' ? <Info size={13} /> : c.level === 'warn' ? <AlertTriangle size={13} /> : <XCircle size={13} />}
                        <span>{c.text}</span>
                        {c.fix === 'fit-captions' && (
                          <button
                            type="button"
                            className="btn btn--small"
                            data-testid="export-fit-captions"
                            onClick={() => {
                              const r = editorStore.getState().apply('Move captions into safe area', (p) => {
                                fitCaptionsForPlatform(p, final, target.id)
                              })
                              if (!r.ok) toast(r.error, 'error')
                            }}
                          >
                            Move captions up
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {savingPreset !== null && (
                <form
                  className="export-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!savingPreset.trim()) return
                    const p = useExportPresets.getState().save(savingPreset, final)
                    setPresetId(p.id)
                    setSavingPreset(null)
                    toast(`Saved preset “${p.name}”`, 'success')
                  }}
                >
                  <span>Preset name</span>
                  <input autoFocus value={savingPreset} maxLength={80} onChange={(e) => setSavingPreset(e.target.value)} placeholder="e.g. Client review 720p" data-testid="export-preset-name" />
                  <button type="submit" className="btn btn--small btn--primary" disabled={!savingPreset.trim()} data-testid="export-preset-confirm">
                    Save
                  </button>
                  <button type="button" className="btn btn--small" onClick={() => setSavingPreset(null)}>
                    Cancel
                  </button>
                </form>
              )}
              <label className="export-row">
                <span>File name</span>
                <input value={fileName} onChange={(e) => setFileName(e.target.value)} data-testid="export-name" />
              </label>
              <label className="export-row">
                <span>Format</span>
                <select
                  value={settings.format}
                  onChange={(e) => {
                    const format = e.target.value as ExportFormat
                    if (format === 'gif' && settings.format !== 'gif') {
                      // GIFs are small: 480p at 15 fps unless changed.
                      setFpsChoice('fixed')
                      patch({ format, fps: GIF_DEFAULT_FPS, ...sizeForPreset(project.settings.width, project.settings.height, 480) })
                      setResPreset('gif-480')
                    } else if (format !== 'gif' && settings.format === 'gif') {
                      setFpsChoice('project')
                      patch({ format, fps: project.settings.fps, width: project.settings.width, height: project.settings.height })
                      setResPreset('project')
                    } else patch({ format })
                  }}
                  data-testid="export-format"
                >
                  {EXPORT_FORMATS.filter((f) => f.id !== 'mp3' || !caps || caps.encoders.includes('libmp3lame')).map((f) => (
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
                {kind === 'video' && settings.format !== 'gif' && (
                  <>
                    <label className="export-row">
                      <span>Codec</span>
                      <select value={settings.videoCodec} onChange={(e) => patch({ videoCodec: e.target.value as ExportSettings['videoCodec'] })} data-testid="export-codec">
                        {videoCodecsFor(settings.format as 'mp4' | 'mov' | 'webm', caps?.encoders ?? null).map((c) => (
                          <option key={c} value={c}>
                            {CODEC_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {settings.videoCodec !== 'vp9' && settings.videoCodec !== 'av1' && (
                      <label className="export-row export-row--check">
                        <span>Hardware encoding</span>
                        <input type="checkbox" checked={settings.hardware} onChange={(e) => {
                            // PR-005: one setting with Settings › Export › Hardware encoding.
                            usePrefs.getState().set({ hardwareEncoding: e.target.checked })
                            patch({ hardware: e.target.checked })
                          }} data-testid="export-hardware" />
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
                  <select
                    value={resPreset}
                    onChange={(e) => {
                      setPresetId('')
                      applyPreset(e.target.value)
                    }}
                    data-testid="export-resolution"
                  >
                    <option value="project">
                      Project ({project.settings.width}×{project.settings.height})
                    </option>
                    {settings.format === 'gif' &&
                      GIF_SIZE_PRESETS.map((n) => {
                        const sz = sizeForPreset(project.settings.width, project.settings.height, n)
                        return (
                          <option key={n} value={`gif-${n}`}>
                            GIF {n}p ({sz.width}×{sz.height})
                          </option>
                        )
                      })}
                    {settings.format !== 'gif' && RESOLUTION_PRESETS.map((p) => {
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
                {settings.format === 'gif' && (
                  <>
                    <label className="export-row">
                      <span>Playback</span>
                      <select value={String(settings.gifLoop ?? 0)} onChange={(e) => patch({ gifLoop: Number(e.target.value) })} data-testid="export-gif-loop">
                        <option value="0">Loop forever</option>
                        <option value="1">Play once</option>
                        <option value="2">Play twice</option>
                        <option value="3">Play 3 times</option>
                      </select>
                    </label>
                    <label className="export-row">
                      <span>Dithering</span>
                      <select value={settings.gifDither ?? 'sierra'} onChange={(e) => patch({ gifDither: e.target.value as ExportSettings['gifDither'] })} data-testid="export-gif-dither">
                        <option value="sierra">Smooth (error diffusion)</option>
                        <option value="bayer">Pattern (smaller file)</option>
                        <option value="none">None (flat colours)</option>
                      </select>
                    </label>
                    <p className="export-summary">GIF has no sound and up to 256 colours per animation; one palette is built from all frames.</p>
                  </>
                )}
                {(settings.format === 'png' || settings.format === 'webm' || settings.format === 'mov') && (
                  <label className="export-row export-row--check">
                    <span>Transparent background</span>
                    <input
                      type="checkbox"
                      checked={!!settings.alpha}
                      data-testid="export-alpha"
                      onChange={(e) => {
                        // MOV keeps alpha only as ProRes 4444.
                        if (e.target.checked && settings.format === 'mov') patch({ alpha: true, videoCodec: 'prores', proresProfile: '4444' })
                        else patch({ alpha: e.target.checked })
                      }}
                    />
                    <em>{supportsAlpha(settings) ? 'Areas without a picture stay see-through' : 'Needs ProRes 4444'}</em>
                  </label>
                )}
                {kind === 'video' && settings.format !== 'gif' && (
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

            {kind === 'video' && hasCaptions && (
              <section className="export-section">
                <h4>Captions</h4>
                <label className="export-row">
                  <span>Captions in the video</span>
                  <select value={captionMode} onChange={(e) => setCaptionMode(e.target.value as CaptionExportMode)} disabled={!supportsSoftSubtitles(final.format)} data-testid="export-caption-mode">
                    {CAPTION_EXPORT_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="export-row export-row--check">
                  <span>Also save a captions file (top caption track)</span>
                  <input type="checkbox" checked={!!captionsOut} onChange={(e) => setCaptionsOut(e.target.checked ? 'srt' : null)} data-testid="export-captions" />
                </label>
                {captionsOut && (
                  <label className="export-row">
                    <span>Format</span>
                    <select value={captionsOut} onChange={(e) => setCaptionsOut(e.target.value as CaptionExportFormat)} data-testid="export-captions-format">
                      {CAPTION_EXPORT_FORMATS.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </section>
            )}
            {supportsCoverSidecar(settings.format) && (
              <section className="export-section" data-testid="export-cover-section">
                <h4>Cover</h4>
                {project.cover ? (
                  <>
                    {supportsCover(settings.format) && (
                      <label className="export-row export-row--check">
                        <span>Embed cover</span>
                        <input type="checkbox" checked={embedCover} onChange={(e) => setEmbedCover(e.target.checked)} data-testid="export-embed-cover" />
                        <em>Thumbnail in Finder and players</em>
                      </label>
                    )}
                    <label className="export-row export-row--check">
                      <span>Save cover image</span>
                      <input type="checkbox" checked={coverSidecar} onChange={(e) => setCoverSidecar(e.target.checked)} data-testid="export-cover-sidecar" />
                      <em>“{fileName || 'Untitled'}-cover.jpg” next to the video</em>
                    </label>
                  </>
                ) : (
                  <div className="export-row">
                    <span>No cover chosen</span>
                    <button type="button" className="btn btn--small" onClick={() => window.dispatchEvent(new Event(COVER_DIALOG_EVENT))}>
                      Choose cover…
                    </button>
                  </div>
                )}
              </section>
            )}

            {kind !== 'image' && settings.format !== 'gif' && (
              <section className="export-section">
                <h4>Audio</h4>
                {kind === 'video' && (
                  <label className="export-row export-row--check">
                    <span>Include audio</span>
                    <input type="checkbox" checked={settings.includeAudio} onChange={(e) => patch({ includeAudio: e.target.checked })} data-testid="export-include-audio" />
                  </label>
                )}
                {kind === 'video' && (
                  <label className="export-row">
                    <span>Separate audio file</span>
                    <select value={settings.companionAudio ?? ''} onChange={(e) => patch({ companionAudio: (e.target.value || null) as CompanionAudioFormat | null })} data-testid="export-companion-audio">
                      <option value="">None</option>
                      <option value="wav">Also save WAV</option>
                      <option value="mp3">Also save MP3</option>
                      <option value="m4a">Also save M4A</option>
                    </select>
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
                    {settings.audioCodec !== 'pcm' && settings.audioCodec !== 'flac' ? (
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
                    <label className="export-row" data-tooltip="Measure the whole mix and set it to a loudness target, with a -1 dBTP peak ceiling">
                      <span>Loudness</span>
                      <select value={settings.loudnessTarget ?? ''} onChange={(e) => patch({ loudnessTarget: e.target.value === '' ? null : Number(e.target.value) })} data-testid="export-loudness">
                        {LOUDNESS_TARGETS.map((t) => (
                          <option key={t.label} value={t.lufs ?? ''}>
                            {t.label}
                          </option>
                        ))}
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
              {kind !== 'image' && (
                <div className="export-row">
                  <span>Files</span>
                  <select value={batch} onChange={(e) => setBatch(e.target.value as typeof batch)} data-testid="export-batch">
                    <option value="none">One file</option>
                    <option value="clips" disabled={selection.length < 1}>
                      One file per selected clip{selection.length ? ` (${clipItems(project, selection).length})` : ''}
                    </option>
                    <option value="markers" disabled={!project.markers.length}>
                      One file per marker section{project.markers.length ? ` (${markerItems(project.markers, range).length})` : ''}
                    </option>
                  </select>
                </div>
              )}
              {batch !== 'none' && batchItems.length > 0 && <p className="export-summary" data-testid="export-batch-summary">{batchItems.length} files named “{fileName} - 01 …”, each with its own range.</p>}
              {supportsChapters(settings.format) && batch === 'none' && project.markers.length > 0 && (
                <label className="export-row export-row--check">
                  <span>Chapters</span>
                  <input type="checkbox" checked={chaptersOn} onChange={(e) => setChaptersOn(e.target.checked)} data-testid="export-chapters" />
                  <em>
                    {chapters.length ? `${chapters.length} from the markers in the range` : 'No markers in the range'}
                    {chapters.length > 0 && (
                      <button
                        type="button"
                        className="btn btn--small"
                        data-testid="export-copy-chapters"
                        onClick={() => void api.app.copyText(chapterListText(chapters)).then((ok) => (ok ? toast('Chapter list copied (paste it into the video description)', 'success') : toast('Could not copy to the clipboard', 'error')))}
                      >
                        Copy list
                      </button>
                    )}
                  </em>
                </label>
              )}
              <p className="export-summary">
                {formatTimecode(range.start, project.settings.fps)} → {formatTimecode(range.end, project.settings.fps)}
                {kind !== 'audio' && ` · ${frames} frame${frames === 1 ? '' : 's'}`}
                {estBytes != null && <span data-testid="export-size-estimate">{` · ≈ ${estBytes >= 1e9 ? `${(estBytes / 1e9).toFixed(2)} GB` : `${(estBytes / 1e6).toFixed(1)} MB`}`}</span>} · no watermark
              </p>
            </section>

            {offline && offline.length > 0 && (
              <div className="export-offline" role="alert" data-testid="export-offline">
                <div className="export-offline__head">
                  <AlertTriangle size={14} />
                  <strong>
                    {offline.length} media file{offline.length > 1 ? 's are' : ' is'} offline
                  </strong>
                </div>
                <p>These parts would export as black frames and silence:</p>
                <ul>
                  {offline.map((m) => (
                    <li key={m.id}>
                      <span title={m.path}>{m.name}</span>
                      <button
                        type="button"
                        className="btn btn--small"
                        onClick={() =>
                          void relinkOne(m).then(() => {
                            const now = editorStore.getState().project.media
                            setOffline((o) => o?.filter((x) => now[x.id]?.missing) ?? null)
                          })
                        }
                      >
                        Relink…
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="export-offline__actions">
                  <button
                    type="button"
                    className="btn btn--small"
                    onClick={() =>
                      void findMissingInFolder().then(() => {
                        const now = editorStore.getState().project.media
                        setOffline((o) => o?.filter((x) => now[x.id]?.missing) ?? null)
                      })
                    }
                  >
                    Search a folder…
                  </button>
                  <button type="button" className="btn btn--small" data-testid="export-offline-anyway" onClick={() => void start({ allowOffline: true })}>
                    Export anyway
                  </button>
                </div>
              </div>
            )}
            {problems.length > 0 && <p className="export-problem">{problems[0]}</p>}
            <footer className="export-dialog__footer">
              {preparing && (
                <span className="export-problem" data-testid="export-preparing">
                  {preparing}
                </span>
              )}
              <button className="btn" onClick={hide}>
                Close
              </button>
              <button className="btn btn--primary" onClick={() => void start()} disabled={busy || problems.length > 0} data-testid="export-start">
                <Play size={13} /> {jobs.length ? 'Add to queue…' : target ? `Export for ${target.name}…` : 'Export…'}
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
