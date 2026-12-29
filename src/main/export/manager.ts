/**
 * Export queue and pipeline (main process).
 *
 * One job runs at a time. For each job main opens a hidden "export worker"
 * window that loads the normal renderer bundle (`#export-worker=<jobId>`), so
 * frames are produced by exactly the same FrameRenderer/compositor/text code as
 * the preview. The worker drives the pipeline over IPC:
 *
 *   init → audio chunks (float32, appended to a temp file) → begin (main spawns
 *   FFmpeg with the rendered frame size) → frame × N (RGBA piped to FFmpeg's
 *   stdin with back-pressure) → finish (close stdin, wait for FFmpeg)
 *
 * Every worker call is checked against the job's worker webContents id, so no
 * other page can feed frames into an export. Cancel kills FFmpeg, closes the
 * worker and deletes the partial output.
 *
 * Fast path ("direct render", main/export/direct.ts): FFmpeg cuts and encodes
 * the footage itself. Windows the app must draw (transitions, PiP, effects) are
 * rendered by the worker first (renderBegin → renderFrame × n → renderEnd, each
 * stored as a short lossless file) and spliced in by the same FFmpeg graph. Originals are never written: an
 * output path that is an imported media file is refused.
 */
import { applyLoudnessTarget } from './loudness'
import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, copyFileSync, existsSync, linkSync, readFileSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, powerSaveBlocker, type WebContents } from 'electron'
import {
  buildPlan,
  companionAudioPath,
  ffmetadataText,
  formatKind,
  normalizeSettings,
  validateExportSettings,
  type ExportJob,
  type ExportPlan,
  type ExportSettings
} from '../../shared/export'
import { IPC } from '../../shared/ipc'
import { allowPath, isAllowed } from '../media/pathPolicy'
import { cacheSubdir } from '../services/appPaths'
import { runTool, spawnFfmpeg as spawnFfmpegNormal } from '../services/ffmpeg'
import { lowerPriority } from './priority'
import { buildEncodeArgs, queuedEncodeInputs, type EncodedVideo } from './ffmpegArgs'
import { buildDirectGraph, overlayConcatList, probeSource, refineSegments, renderPartArgs, type DirectSpec, type SourceProbe, type HlgLut, hlgLutCube, hlgProbeArgs } from './direct'
import { lutProbePicture } from '../../core/export/hlgProbe'
import { exportCapabilities } from './encoders'
import { EtaEstimator } from './eta'
import { addToHistory, loadHistory, saveHistory } from './history'
import { notifyExportFinished, showExportProgress } from './notify'
import { isCoverPath } from '../ipc/projectTools'
import { isCacheKey } from '../../core/render/renderCache'
import { findRendered, pruneRenderCache, renderCachePath, renderCacheTempPath } from '../render/store'
import { storedFramesArgs, storedFramesReadArgs } from '../render/args'

interface ProjectLike {
  name?: string
  settings: { width: number; height: number }
  media?: Record<string, { path?: string; convertedPath?: string; proxyPath?: string; reversedPath?: string; derived?: { path?: string }[] }>
}

const HW_FAILED_NOTE = 'The hardware encoder failed, so this export was finished with the software encoder (slower).'
const MAX_OVERLAY_FILES = 2000

/** Export FFmpeg runs below normal priority, so editing during an export stays smooth (see ./priority.ts). */
function spawnFfmpeg(args: string[]): ChildProcess {
  const proc = spawnFfmpegNormal(args)
  lowerPriority(proc.pid)
  return proc
}

/** Each cut is its own FFmpeg input (demuxer + decoder). */
const MAX_DIRECT_INPUTS = 250
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

interface Runtime {
  job: ExportJob
  project: ProjectLike
  plan: ExportPlan
  worker: BrowserWindow | null
  workerId: number | null
  ffmpeg: ChildProcess | null
  ffmpegExit: Promise<{ code: number | null; signal: string | null }> | null
  stderr: string
  audioPath: string | null
  audioFd: number | null
  audioFramesWritten: number
  /** The loudness target was applied to the audio file (once per job, even if the encode restarts). */
  loudnessDone?: boolean
  cancelled: boolean
  eta: EtaEstimator
  lastEmit: number
  /** Output file or printf pattern. */
  target: string
  /** Direct render: folder of overlay PNGs (index → file). */
  overlayDir: string | null
  overlayFiles: string[]
  /** Direct render: windows the worker rendered (transitions, PiP, ...), in timeline order. */
  renderParts: { path: string; frames: number; written: number; width: number; height: number; done: boolean; key?: string; reused?: boolean }[]
  renderProc: ChildProcess | null
  renderExit: Promise<{ code: number | null; signal: string | null }> | null
  /** Rendered frames planned for the whole job / written so far (progress). */
  renderTotal: number
  renderWritten: number
  /** The hardware encoder failed during this job: encode with software from now on. */
  softwareOnly: boolean
  /** FFmpeg (hardware encoder) died mid-render: the worker must begin again from the first frame. */
  restart: boolean
  /** The running FFmpeg uses a hardware encoder. */
  hardwareRun: boolean
  /** Notes added by the current FFmpeg run (dropped if it is retried). */
  runNotes: string[]
  /** Frame-by-frame export: size of the frames the worker sends (workerBegin). */
  frameSize: { width: number; height: number } | null
  /** EX-029: heavy segment being kept for later exports while its frames go to the encoder. */
  frameStore: { proc: ChildProcess; tmp: string; key: string; remaining: number; exit: Promise<number | null> } | null
  /** EX-029: frames / segments of this job fed from the render cache. */
  framesReused: number
  segmentsReused: number
}

/** Paths a user picked in the export save dialog (only these may be written). */
const chosenOutputs = new Set<string>()

export function allowOutputPath(p: string): void {
  chosenOutputs.add(normalize(p))
}

function sequencePattern(outputPath: string): string {
  const ext = extname(outputPath)
  const base = basename(outputPath, ext)
  return join(dirname(outputPath), `${base}_%05d${ext}`)
}

function sequenceFiles(outputPath: string): string[] {
  const ext = extname(outputPath)
  const base = basename(outputPath, ext)
  const dir = dirname(outputPath)
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_\\d{5}${ext.replace('.', '\\.')}$`)
  try {
    return readdirSync(dir)
      .filter((f) => re.test(f))
      .sort()
      .map((f) => join(dir, f))
  } catch {
    return []
  }
}

/** Append `frames` stereo float32 frames of silence, in 1 MiB writes. */
function writeSilence(fd: number, frames: number): void {
  const zero = new Uint8Array(1 << 20)
  let bytes = Math.max(0, frames) * 8
  while (bytes > 0) {
    const n = Math.min(bytes, zero.byteLength)
    writeSync(fd, zero, 0, n)
    bytes -= n
  }
}

function safeUnlink(p: string): void {
  try {
    if (existsSync(p)) unlinkSync(p)
  } catch {
    /* ignore */
  }
}

/** True if `out` would overwrite a media file of the project or any imported file. */
export function wouldOverwriteMedia(out: string, project: ProjectLike): boolean {
  const n = normalize(out)
  for (const m of Object.values(project.media ?? {})) {
    for (const p of [m.path, m.convertedPath, m.proxyPath, m.reversedPath, ...(m.derived ?? []).map((d) => d.path)]) if (p && normalize(p) === n) return true
  }
  return isAllowed(n) && existsSync(n) && !chosenOutputs.has(n)
}

export class ExportManager {
  private queue: Runtime[] = []
  private running: Runtime | null = null
  private history: ExportJob[] = loadHistory()
  /** powerSaveBlocker id while an export runs (keeps the Mac awake and the app out of App Nap). */
  private powerBlock: number | null = null

  constructor(private rendererEntry: { preload: string; load: (w: BrowserWindow, hash: string) => Promise<void> }) {
    app.on('before-quit', () => this.shutdown())
    // e2e: is the power-save blocker on?
    ;(globalThis as { __clExportPowerBlock?: () => boolean }).__clExportPowerBlock = () =>
      this.powerBlock != null && powerSaveBlocker.isStarted(this.powerBlock)
  }

  /**
   * Exports keep running while CreatorLand is in the background or minimized
   * (the worker window has backgroundThrottling off). This also stops the Mac
   * from sleeping or App-Napping the app until the queue is empty. Closing a
   * laptop lid still sleeps the Mac.
   */
  private updatePowerBlock(): void {
    const busy = !!this.running || this.queue.length > 0
    if (busy && this.powerBlock == null) this.powerBlock = powerSaveBlocker.start('prevent-app-suspension')
    else if (!busy && this.powerBlock != null) {
      if (powerSaveBlocker.isStarted(this.powerBlock)) powerSaveBlocker.stop(this.powerBlock)
      this.powerBlock = null
    }
  }

  // ---------------------------------------------------------------- queue API

  list(): { jobs: ExportJob[]; history: ExportJob[] } {
    const jobs = [this.running, ...this.queue].filter((r): r is Runtime => !!r).map((r) => r.job)
    return { jobs, history: this.history }
  }

  clearHistory(): void {
    this.history = []
    saveHistory(this.history)
  }

  async enqueue(projectIn: unknown, settingsIn: unknown, opts: { allowUnchosenOutput?: boolean } = {}): Promise<ExportJob> {
    const project = projectIn as ProjectLike
    if (!project || typeof project !== 'object' || !project.settings || !(project.settings.width > 0) || !(project.settings.height > 0)) {
      throw new Error('Invalid project')
    }
    const settings = normalizeSettings(settingsIn as ExportSettings)
    const errs = validateExportSettings(settings)
    if (errs.length) throw new Error(errs.join('; '))
    const out = normalize(settings.outputPath)
    if (!opts.allowUnchosenOutput && !chosenOutputs.has(out)) throw new Error('Choose the output file in the save dialog')
    if (!existsSync(dirname(out))) throw new Error('Output folder does not exist')
    if (wouldOverwriteMedia(out, project)) throw new Error('Refusing to overwrite an imported media file. Choose another name.')
    if ([this.running, ...this.queue].some((r) => r && normalize(r.job.outputPath) === out)) throw new Error('Another queued export writes to the same file')
    settings.outputPath = out
    // Chapters (EX-025): main writes the ffmetadata file itself; a path from the renderer is never used.
    delete settings.metadataFile
    if (settings.chapters?.length) {
      const meta = join(cacheSubdir('export'), `${randomUUID()}.ffmeta`)
      writeFileSync(meta, ffmetadataText(undefined, settings.chapters, settings.range.end - settings.range.start))
      settings.metadataFile = meta
    }
    // Covers come only from main's own cover folder (rendered by the editor, projectTools:writeCover).
    if (settings.coverImagePath && !isCoverPath(settings.coverImagePath)) throw new Error('Cover image not found. Open the cover again and retry.')

    // TX-053: the soft subtitle text goes to a file FFmpeg reads as a second input.
    if (settings.softSubtitles) {
      settings.subtitlePath = join(cacheSubdir('export'), `${randomUUID()}.srt`)
      writeFileSync(settings.subtitlePath, settings.softSubtitles, 'utf8')
      delete settings.softSubtitles // the job (and its history entry) keeps only the file path
    }
    const plan = buildPlan(settings, project.settings.width, project.settings.height)
    const caps = await exportCapabilities()
    const sequence = formatKind(settings.format) === 'image' && settings.frameMode === 'sequence'
    // The audio mix is only written once the job runs; a placeholder path makes the queued
    // summary say what the export will contain (it said "no audio" until encoding began).
    const preview = buildEncodeArgs(settings, caps, queuedEncodeInputs(plan, settings), out)
    const job: ExportJob = {
      id: randomUUID(),
      name: basename(out),
      projectName: String(project.name ?? 'Untitled'),
      outputPath: out,
      outputFiles: [],
      settings,
      summary: preview.summary,
      state: 'queued',
      progress: 0,
      etaSec: null,
      renderFps: null,
      framesDone: 0,
      framesTotal: plan.frames,
      videoEncoder: preview.videoEncoder,
      audioEncoder: preview.audioEncoder,
      notes: preview.notes,
      createdAt: Date.now()
    }
    const rt: Runtime = {
      job,
      project,
      plan,
      worker: null,
      workerId: null,
      ffmpeg: null,
      ffmpegExit: null,
      stderr: '',
      audioPath: null,
      audioFd: null,
      audioFramesWritten: 0,
      overlayDir: null,
      overlayFiles: [],
      renderParts: [],
      renderProc: null,
      renderExit: null,
      renderTotal: 0,
      renderWritten: 0,
      softwareOnly: false,
      restart: false,
      hardwareRun: false,
      runNotes: [],
      frameSize: null,
      frameStore: null,
      framesReused: 0,
      segmentsReused: 0,
      cancelled: false,
      eta: new EtaEstimator(),
      lastEmit: 0,
      target: sequence ? sequencePattern(out) : out
    }
    this.queue.push(rt)
    this.emit(rt, true)
    this.pump()
    // EX-011: the same range's mix as a separate audio file next to the video, queued right after it.
    if (settings.companionAudio) {
      const fmt = settings.companionAudio
      try {
        await this.enqueue(
          project,
          { ...settings, format: fmt, outputPath: companionAudioPath(out, fmt), companionAudio: null, chapters: undefined, metadataFile: undefined, coverImagePath: undefined, coverSidecar: false, includeAudio: true },
          { allowUnchosenOutput: true }
        )
      } catch (e) {
        job.notes = [...(job.notes ?? []), `The separate audio file was not queued: ${e instanceof Error ? e.message : String(e)}`]
        this.emit(rt, true)
      }
    }
    return job
  }

  /**
   * EX-031: one job per range (selected clips or marker ranges), each written
   * next to the chosen file as `<name> - <label>.<ext>`. The chosen path must
   * come from the save dialog; the derived names are allowed from it.
   */
  async enqueueBatch(projectIn: unknown, settingsIn: unknown, itemsIn: unknown): Promise<ExportJob[]> {
    const settings = settingsIn as ExportSettings
    const out = normalize(String(settings?.outputPath ?? ''))
    if (!chosenOutputs.has(out)) throw new Error('Choose the output file in the save dialog')
    if (!Array.isArray(itemsIn) || itemsIn.length === 0) throw new Error('Nothing to export')
    if (itemsIn.length > 200) throw new Error('At most 200 files can be exported in one batch')
    const ext = extname(out)
    const base = out.slice(0, out.length - ext.length)
    const jobs: ExportJob[] = []
    const used = new Set<string>()
    for (const [i, raw] of itemsIn.entries()) {
      const it = raw as { start?: unknown; end?: unknown; label?: unknown }
      const start = Number(it?.start)
      const end = Number(it?.end)
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || start < 0) throw new Error(`Item ${i + 1} has an empty range`)
      let label = String(it?.label ?? '').replace(/[\\/:*?"<>|\0\r\n]/g, '_').trim().slice(0, 80) || String(i + 1)
      while (used.has(label.toLowerCase())) label = `${label} (${i + 1})`
      used.add(label.toLowerCase())
      jobs.push(await this.enqueue(projectIn, { ...settings, range: { start, end }, chapters: undefined, outputPath: `${base} - ${label}${ext}` }, { allowUnchosenOutput: true }))
    }
    return jobs
  }

  cancel(jobId: string): boolean {
    const qi = this.queue.findIndex((r) => r.job.id === jobId)
    if (qi >= 0) {
      const [rt] = this.queue.splice(qi, 1)
      this.finalize(rt, 'cancelled')
      return true
    }
    if (this.running?.job.id === jobId) {
      this.running.cancelled = true
      this.abort(this.running, 'cancelled')
      return true
    }
    return false
  }

  private pump(): void {
    this.updatePowerBlock()
    if (this.running || this.queue.length === 0) return
    const rt = this.queue.shift()!
    this.running = rt
    void this.start(rt)
  }

  private async start(rt: Runtime): Promise<void> {
    rt.job.state = 'preparing'
    rt.job.startedAt = Date.now()
    this.emit(rt, true)
    try {
      const win = new BrowserWindow({
        show: false,
        width: 640,
        height: 360,
        paintWhenInitiallyHidden: true,
        webPreferences: {
          preload: this.rendererEntry.preload,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          spellcheck: false,
          backgroundThrottling: false
        }
      })
      rt.worker = win
      rt.workerId = win.webContents.id
      win.webContents.on('render-process-gone', (_e, d) => this.fail(rt, `Export renderer stopped (${d.reason})`))
      win.on('closed', () => {
        if (this.running === rt && !rt.cancelled && rt.job.state !== 'done') this.fail(rt, 'Export window closed')
      })
      win.webContents.once('did-finish-load', () => lowerPriority(win.webContents.getOSProcessId()))
      await this.rendererEntry.load(win, `export-worker=${rt.job.id}`)
    } catch (err) {
      this.fail(rt, err instanceof Error ? err.message : String(err))
    }
  }

  // ---------------------------------------------------------------- worker API

  /** Finds the running job for a worker call, or throws if the sender isn't its worker. */
  private workerJob(sender: WebContents, jobId: unknown): Runtime | null {
    const rt = this.running
    if (!rt || rt.job.id !== jobId || rt.workerId !== sender.id) throw new Error('Not an export worker for this job')
    return rt.cancelled ? null : rt
  }

  workerInit(sender: WebContents, jobId: unknown) {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return null
    rt.job.state = 'rendering'
    this.emit(rt, true)
    return { jobId: rt.job.id, project: rt.project, settings: rt.job.settings, plan: rt.plan }
  }

  /** Append interleaved float32 stereo samples (one chunk). Returns false when cancelled. */
  workerAudio(sender: WebContents, jobId: unknown, data: unknown): boolean {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    if (!(data instanceof Uint8Array) || data.byteLength % 8 !== 0) throw new Error('Invalid audio chunk')
    if (rt.audioFd == null) {
      rt.audioPath = join(cacheSubdir('export'), `${rt.job.id}.f32`)
      rt.audioFd = openSync(rt.audioPath, 'w')
    }
    const remaining = (rt.plan.audioFrames - rt.audioFramesWritten) * 8
    const bytes = Math.min(remaining, data.byteLength)
    if (bytes > 0) writeSync(rt.audioFd, data, 0, bytes)
    rt.audioFramesWritten += bytes / 8
    // Audio mixing is the first ~5% of progress for video exports.
    const audioShare = rt.plan.hasVideo ? 0.05 : 0.9
    rt.job.progress = Math.min(audioShare, (rt.audioFramesWritten / Math.max(1, rt.plan.audioFrames)) * audioShare)
    this.emit(rt)
    return true
  }

  /**
   * FFmpeg arguments for this job. Uses the hardware encoder (VideoToolbox) when the settings
   * ask for it and it passed its test encode, unless it already failed during this job.
   * `CREATORLAND_DEBUG_EXPORT=fail-hw` makes the first attempt behave like a failing hardware
   * encoder (tests the software retry where there is no VideoToolbox).
   */
  private async encodePlan(rt: Runtime, inputs: Parameters<typeof buildEncodeArgs>[2]) {
    const caps = await exportCapabilities()
    const plan = buildEncodeArgs(rt.job.settings, rt.softwareOnly ? { ...caps, hardware: [] } : caps, inputs, rt.target)
    const simulated = process.env.CREATORLAND_DEBUG_EXPORT === 'fail-hw' && !rt.softwareOnly && rt.plan.hasVideo
    const notes = rt.softwareOnly ? [...plan.notes.filter((n) => !/^Hardware encoder/.test(n)), HW_FAILED_NOTE] : plan.notes
    return { plan: { ...plan, notes }, hardware: simulated || /_videotoolbox$/.test(plan.videoEncoder ?? ''), args: simulated ? ['-no_such_option', ...plan.args] : plan.args }
  }

  /** Remove what a failed FFmpeg run left behind and reset progress, keeping the job alive. */
  private resetRun(rt: Runtime, dropNotes: string[]): void {
    const files = rt.target === rt.job.outputPath ? [rt.job.outputPath] : sequenceFiles(rt.job.outputPath)
    files.forEach(safeUnlink)
    rt.ffmpeg = null
    rt.ffmpegExit = null
    rt.stderr = ''
    rt.job.framesDone = 0
    rt.job.notes = rt.job.notes.filter((n) => !dropNotes.includes(n))
    rt.eta.reset()
  }

  /** Spawn FFmpeg once audio is ready and the worker knows its frame size. */
  async workerBegin(sender: WebContents, jobId: unknown, size: unknown): Promise<boolean> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    await this.finishAudio(rt)
    let renderWidth: number | undefined
    let renderHeight: number | undefined
    if (rt.plan.hasVideo) {
      const s = size as { width?: unknown; height?: unknown }
      renderWidth = Number(s?.width)
      renderHeight = Number(s?.height)
      if (!Number.isInteger(renderWidth) || !Number.isInteger(renderHeight) || renderWidth < 1 || renderHeight < 1 || renderWidth > rt.job.settings.width || renderHeight > rt.job.settings.height) {
        throw new Error('Invalid frame size')
      }
    }
    if (rt.restart) {
      rt.restart = false
      this.resetRun(rt, rt.runNotes)
    }
    this.dropFrameStore(rt)
    rt.framesReused = rt.segmentsReused = 0
    rt.frameSize = renderWidth && renderHeight ? { width: renderWidth, height: renderHeight } : null
    const { plan, hardware, args } = await this.encodePlan(rt, { renderWidth, renderHeight, audioRawPath: rt.audioPath ?? undefined })
    rt.job.videoEncoder = plan.videoEncoder
    rt.job.audioEncoder = plan.audioEncoder
    rt.runNotes = plan.notes
    rt.job.notes = [...rt.job.notes, ...plan.notes]
    rt.job.summary = plan.summary
    rt.hardwareRun = hardware
    const proc = spawnFfmpeg(args)
    rt.ffmpeg = proc
    proc.stderr?.on('data', (d: Buffer) => {
      rt.stderr = (rt.stderr + d.toString()).slice(-4000)
    })
    proc.stdin?.on('error', () => {
      /* EPIPE when FFmpeg exits early; reported via the exit code */
    })
    rt.ffmpegExit = new Promise((resolve) => {
      proc.on('error', (err) => {
        rt.stderr += `\n${err.message}`
        resolve({ code: -1, signal: null })
      })
      proc.on('close', (code, signal) => resolve({ code, signal }))
    })
    void rt.ffmpegExit.then(({ code }) => {
      // FFmpeg died while frames were still coming: fail now instead of waiting for the worker.
      if (this.running !== rt || rt.ffmpeg !== proc || rt.job.state !== 'rendering' || code === 0 || rt.cancelled) return
      if (hardware && !rt.softwareOnly) {
        // The hardware encoder gave up: have the worker start over with the software encoder.
        console.warn('[export] hardware encoder failed, retrying with software:', this.ffmpegError(rt, code))
        rt.softwareOnly = true
        rt.restart = true
        return
      }
      this.fail(rt, this.ffmpegError(rt, code))
    })
    if (!rt.plan.hasVideo) proc.stdin?.end()
    rt.eta.reset()
    this.emit(rt, true)
    return true
  }

  /**
   * GPU export path: the worker encodes on the GPU / hardware encoder (WebCodecs) and sends
   * the encoded stream; FFmpeg only muxes it with the audio. Called once the encoder produced
   * its first chunk (its colour signalling is known then).
   */
  async workerEncodedBegin(sender: WebContents, jobId: unknown, infoIn: unknown): Promise<boolean> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    const info = infoIn as Partial<EncodedVideo> & { width?: unknown; height?: unknown }
    const code = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255
    const c = info?.color
    if (!info || (info.codec !== 'h264' && info.codec !== 'hevc') || !c || !code(c.primaries) || !code(c.transfer) || !code(c.matrix)) throw new Error('Invalid encoded video')
    if (info.width !== rt.job.settings.width || info.height !== rt.job.settings.height) throw new Error('Invalid frame size')
    if (rt.job.settings.format !== 'mp4' && rt.job.settings.format !== 'mov') throw new Error('Encoded video needs MP4 or MOV')
    await this.finishAudio(rt)
    const encoded: EncodedVideo = { codec: info.codec, hardware: !!info.hardware, color: { primaries: c.primaries, transfer: c.transfer, matrix: c.matrix, fullRange: !!c.fullRange } }
    const plan = buildEncodeArgs(rt.job.settings, await exportCapabilities(), { renderWidth: rt.job.settings.width, renderHeight: rt.job.settings.height, audioRawPath: rt.audioPath ?? undefined, encoded }, rt.target)
    rt.job.videoEncoder = plan.videoEncoder
    rt.job.audioEncoder = plan.audioEncoder
    rt.runNotes = plan.notes
    rt.job.notes = [...rt.job.notes, ...plan.notes]
    rt.job.summary = plan.summary
    rt.hardwareRun = false
    if (process.env.CREATORLAND_DEBUG_EXPORT) console.log('[export] gpu mux:', plan.args.join(' '))
    const proc = spawnFfmpeg(plan.args)
    rt.ffmpeg = proc
    rt.stderr = ''
    proc.stderr?.on('data', (d: Buffer) => {
      rt.stderr = (rt.stderr + d.toString()).slice(-4000)
    })
    proc.stdin?.on('error', () => undefined)
    rt.ffmpegExit = new Promise((resolve) => {
      proc.on('error', (err) => {
        rt.stderr += `\n${err.message}`
        resolve({ code: -1, signal: null })
      })
      proc.on('close', (code, signal) => resolve({ code, signal }))
    })
    void rt.ffmpegExit.then(({ code }) => {
      if (this.running !== rt || rt.ffmpeg !== proc || rt.job.state !== 'rendering' || code === 0 || rt.cancelled) return
      this.fail(rt, this.ffmpegError(rt, code))
    })
    rt.eta.reset()
    this.emit(rt, true)
    return true
  }

  /** GPU export path: encoded data for `frames` more frames (in order). False = cancelled. */
  async workerEncodedChunk(sender: WebContents, jobId: unknown, data: unknown, frames: unknown): Promise<boolean> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    const stdin = rt.ffmpeg?.stdin
    if (!stdin || stdin.destroyed) throw new Error(this.ffmpegError(rt, null))
    if (!(data instanceof Uint8Array) || data.byteLength > 64 * 1024 * 1024) throw new Error('Invalid encoded chunk')
    if (!Number.isInteger(frames) || (frames as number) < 0 || (frames as number) > 1000) throw new Error('Invalid frame count')
    if (!stdin.write(data)) await Promise.race([once(stdin, 'drain'), rt.ffmpegExit])
    if (frames) {
      rt.job.framesDone = Math.min(rt.plan.frames, rt.job.framesDone + (frames as number))
      const now = Date.now()
      rt.eta.update(rt.job.framesDone, now)
      const base = rt.plan.hasAudio ? 0.05 : 0
      rt.job.progress = base + (rt.job.framesDone / Math.max(1, rt.plan.frames)) * (0.99 - base)
      rt.job.renderFps = rt.eta.rate()
      rt.job.etaSec = rt.eta.eta(rt.plan.frames)
      this.emit(rt)
    }
    return !rt.cancelled
  }

  /** GPU export path failed in the worker (encoder error): drop this run; the worker renders frames instead. */
  async workerEncodedAbort(sender: WebContents, jobId: unknown): Promise<boolean> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    const proc = rt.ffmpeg
    if (proc && proc.exitCode == null) {
      rt.ffmpeg = null // the exit handler must not fail the job
      proc.stdin?.destroy()
      proc.kill('SIGKILL')
      await new Promise((r) => proc.once('close', r))
    }
    this.resetRun(rt, rt.runNotes)
    this.emit(rt, true)
    return !rt.cancelled
  }

  /** Close the temp audio file, then bring it to the loudness target if one is set (AU-057). */
  private async finishAudio(rt: Runtime): Promise<void> {
    this.closeAudio(rt)
    const target = rt.job.settings.loudnessTarget
    if (target == null || !rt.audioPath || rt.loudnessDone) return
    rt.loudnessDone = true
    const r = await applyLoudnessTarget(rt.audioPath, target)
    const note = r.before == null ? 'Loudness target skipped: the mix is silent' : `Loudness ${r.before.toFixed(1)} → ${r.after?.toFixed(1) ?? '?'} LUFS (peak ${r.truePeakDb.toFixed(1)} dBTP)`
    if (rt.job.notes.length < 12) rt.job.notes.push(note)
  }

  /** Finish the temp audio file (pad with silence if the worker sent fewer samples than planned). */
  private closeAudio(rt: Runtime): void {
    if (rt.audioFd != null) {
      writeSilence(rt.audioFd, rt.plan.audioFrames - rt.audioFramesWritten)
      closeSync(rt.audioFd)
      rt.audioFd = null
    }
    if (rt.plan.hasAudio && !rt.audioPath) {
      rt.audioPath = join(cacheSubdir('export'), `${rt.job.id}.f32`)
      const fd = openSync(rt.audioPath, 'w')
      writeSilence(fd, rt.plan.audioFrames)
      closeSync(fd)
    }
  }

  workerNote(sender: WebContents, jobId: unknown, note: unknown): void {
    const rt = this.workerJob(sender, jobId)
    if (!rt || typeof note !== 'string' || rt.job.notes.length >= 12) return
    rt.job.notes.push(note.slice(0, 300))
    this.emit(rt, true)
  }

  /** Direct render: store overlay PNG `index`. */
  workerOverlay(sender: WebContents, jobId: unknown, index: unknown, png: unknown): boolean {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= MAX_OVERLAY_FILES) throw new Error('Invalid overlay index')
    if (!(png instanceof Uint8Array) || png.byteLength > 64 * 1024 * 1024 || !PNG_SIG.every((b, i) => png[i] === b)) throw new Error('Invalid overlay image')
    if (!rt.overlayDir) {
      rt.overlayDir = join(cacheSubdir('export'), `${rt.job.id}-overlays`)
      mkdirSync(rt.overlayDir, { recursive: true })
    }
    const file = join(rt.overlayDir, `ov_${String(index).padStart(5, '0')}.png`)
    writeFileSync(file, png)
    rt.overlayFiles[index as number] = file
    return true
  }

  /** Progress after audio and the rendered windows (rendering a frame costs ~4 FFmpeg frames). */
  private renderShareEnd(rt: Runtime): number {
    const base = rt.plan.hasAudio ? 0.05 : 0
    const w = 4 * rt.renderTotal
    return base + (w / (w + rt.plan.frames)) * (0.99 - base)
  }

  /**
   * Direct render: start storing rendered window `index` (`frames` RGBA frames of
   * `size`; `total` = rendered frames in the whole export, for progress).
   */
  workerRenderBegin(sender: WebContents, jobId: unknown, index: unknown, frames: unknown, total: unknown, size: unknown, key?: unknown): boolean {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    const { width, height } = this.checkRenderWindow(rt, index, frames, total, size)
    if (!rt.overlayDir) {
      rt.overlayDir = join(cacheSubdir('export'), `${rt.job.id}-overlays`)
      mkdirSync(rt.overlayDir, { recursive: true })
    }
    const path = join(rt.overlayDir, `win_${String(index).padStart(4, '0')}.mkv`)
    rt.renderTotal = total as number
    rt.renderParts.push({ path, frames: frames as number, written: 0, width, height, done: false, ...(isCacheKey(key) ? { key } : {}) })
    const proc = spawnFfmpeg(renderPartArgs(width, height, rt.plan.fps, path))
    rt.renderProc = proc
    rt.stderr = ''
    proc.stderr?.on('data', (d: Buffer) => {
      rt.stderr = (rt.stderr + d.toString()).slice(-4000)
    })
    proc.stdin?.on('error', () => undefined)
    rt.renderExit = new Promise((resolve) => {
      proc.on('error', (err) => {
        rt.stderr += `\n${err.message}`
        resolve({ code: -1, signal: null })
      })
      proc.on('close', (code, signal) => resolve({ code, signal }))
    })
    return true
  }

  /** Validates a rendered window's position, frame counts and size (renderBegin / renderReuse). */
  private checkRenderWindow(rt: Runtime, index: unknown, frames: unknown, total: unknown, size: unknown): { width: number; height: number } {
    if (index !== rt.renderParts.length || rt.renderProc) throw new Error('Invalid rendered window')
    if (!Number.isInteger(frames) || (frames as number) < 1 || (frames as number) > rt.plan.frames) throw new Error('Invalid rendered window frames')
    if (!Number.isInteger(total) || (total as number) < (frames as number) || (total as number) > rt.plan.frames) throw new Error('Invalid rendered window total')
    const s = size as { width?: unknown; height?: unknown }
    const width = Number(s?.width)
    const height = Number(s?.height)
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width > rt.job.settings.width || height > rt.job.settings.height) throw new Error('Invalid frame size')
    return { width, height }
  }

  /**
   * EX-029: reuse a window an earlier export rendered with the same content key
   * (core/render/renderCache.ts: every resolved layer, clip, media file, size and
   * frame rate). The stored file is the same lossless FFV1 the worker would make
   * again, so the export is bit-identical. 'miss' = render it.
   */
  workerRenderReuse(sender: WebContents, jobId: unknown, index: unknown, frames: unknown, total: unknown, size: unknown, key: unknown): 'reused' | 'miss' | false {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    const { width, height } = this.checkRenderWindow(rt, index, frames, total, size)
    if (!isCacheKey(key)) return 'miss'
    const found = findRendered('export', key)
    if (!found) return 'miss'
    rt.renderTotal = total as number
    rt.renderParts.push({ path: found, frames: frames as number, written: frames as number, width, height, done: true, key, reused: true })
    rt.renderWritten += frames as number
    const base = rt.plan.hasAudio ? 0.05 : 0
    rt.job.progress = base + (rt.renderWritten / Math.max(1, rt.renderTotal)) * (this.renderShareEnd(rt) - base)
    this.emit(rt)
    return 'reused'
  }

  /** Direct render: one RGBA frame of the current window. False = cancelled. */
  async workerRenderFrame(sender: WebContents, jobId: unknown, data: unknown): Promise<boolean> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    const part = rt.renderParts[rt.renderParts.length - 1]
    const stdin = rt.renderProc?.stdin
    if (!part || !stdin || part.done) throw new Error('No rendered window open')
    if (!(data instanceof Uint8Array) || data.byteLength !== part.width * part.height * 4 || part.written >= part.frames) throw new Error('Invalid frame')
    if (stdin.destroyed) throw new Error(this.ffmpegError(rt, null))
    if (!stdin.write(data)) await Promise.race([once(stdin, 'drain'), rt.renderExit])
    part.written++
    rt.renderWritten++
    const base = rt.plan.hasAudio ? 0.05 : 0
    rt.job.progress = base + (rt.renderWritten / Math.max(1, rt.renderTotal)) * (this.renderShareEnd(rt) - base)
    this.emit(rt)
    return !rt.cancelled
  }

  /** Direct render: close the current window. 'ok', 'cancelled' or why it could not be stored. */
  async workerRenderEnd(sender: WebContents, jobId: unknown): Promise<'ok' | 'cancelled' | { fallback: string }> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return 'cancelled'
    const part = rt.renderParts[rt.renderParts.length - 1]
    if (!part || !rt.renderProc || part.done) throw new Error('No rendered window open')
    rt.renderProc.stdin?.end()
    const res = (await rt.renderExit) ?? { code: -1, signal: null }
    rt.renderProc = null
    rt.renderExit = null
    if (rt.cancelled || this.running !== rt) return 'cancelled'
    if (res.code !== 0 || part.written !== part.frames || !existsSync(part.path)) {
      const why = this.ffmpegError(rt, res.code)
      console.warn('[export] storing rendered window failed:', why)
      return { fallback: `could not store rendered frames: ${why.slice(0, 200)}` }
    }
    part.done = true
    if (part.key) this.keepRenderedWindow(rt, part.path, part.key)
    return 'ok'
  }

  /** EX-029: keep a freshly rendered window in the render cache (hard link, else copy) for later exports. */
  private keepRenderedWindow(rt: Runtime, path: string, key: string): void {
    try {
      const final = renderCachePath('export', key)
      if (existsSync(final)) return
      const tmp = renderCacheTempPath('export', key)
      rmSync(tmp, { force: true })
      try {
        linkSync(path, tmp)
      } catch {
        copyFileSync(path, tmp)
      }
      renameSync(tmp, final)
      pruneRenderCache('export', new Set(rt.renderParts.map((p) => p.path).concat(final)))
    } catch (err) {
      console.warn('[export] could not keep the rendered window:', err instanceof Error ? err.message : String(err))
    }
  }

  /** The job's scratch folder (overlays, rendered windows, LUTs), removed with the job. */
  private jobDir(rt: Runtime): string {
    if (!rt.overlayDir) {
      rt.overlayDir = join(cacheSubdir('export'), `${rt.job.id}-overlays`)
      mkdirSync(rt.overlayDir, { recursive: true })
    }
    return rt.overlayDir
  }

  /**
   * Direct render: for an HLG source, a short lossless file of the tone-map probe
   * picture in the source's codec (core/export/hlgProbe.ts), for the worker to
   * decode and sample like the footage. Null when the source isn't HLG or its
   * codec can't be probed (the export then renders that footage frame by frame).
   */
  async workerHlgProbe(sender: WebContents, jobId: unknown, mediaId: unknown): Promise<string | null> {
    const rt = this.workerJob(sender, jobId)
    if (!rt || typeof mediaId !== 'string') return null
    const m = rt.project.media?.[mediaId]
    const path = m && [m.convertedPath, m.path].find((p): p is string => !!p && existsSync(p))
    if (!path) return null
    try {
      const probe = await probeSource(path)
      if (!probe.hdr || probe.transfer !== 'hlg' || !probe.codec) return null
      const ext = probe.codec === 'hevc' ? 'mov' : 'mp4'
      const out = join(cacheSubdir('export'), `hlg-probe-v1-${probe.codec}.${ext}`)
      if (!existsSync(out)) {
        const pic = lutProbePicture()
        const raw = `${out}.${process.pid}.yuv`
        const tmp = `${out}.${process.pid}.${ext}`
        const args = hlgProbeArgs(probe.codec, raw, pic.width, pic.height, tmp)
        if (!args) return null
        writeFileSync(raw, new Uint8Array(pic.data.buffer, pic.data.byteOffset, pic.data.byteLength))
        try {
          await runTool('ffmpeg', args, { timeoutMs: 120_000 })
          renameSync(tmp, out)
        } finally {
          rmSync(raw, { force: true })
          rmSync(tmp, { force: true })
        }
      }
      allowPath(out)
      return out
    } catch (err) {
      console.warn('[export] HLG probe failed:', err)
      return null
    }
  }

  /** Check a direct-render spec against the job (the worker is a renderer: don't trust it blindly). */
  private validateDirect(rt: Runtime, specIn: unknown): DirectSpec {
    const spec = specIn as DirectSpec
    const bad = (m: string) => new Error(`Invalid direct render: ${m}`)
    if (!spec || typeof spec !== 'object' || !Array.isArray(spec.segments) || !Array.isArray(spec.overlays)) throw bad('shape')
    if (!Number.isInteger(spec.width) || !Number.isInteger(spec.height) || spec.width < 2 || spec.height < 2 || spec.width > rt.job.settings.width || spec.height > rt.job.settings.height) throw bad('size')
    if (spec.fps !== rt.plan.fps) throw bad('fps')
    if (spec.segments.length < 1 || spec.segments.length > 1000 || spec.overlays.length > 100_000) throw bad('too many parts')
    let n = 0
    let renders = 0
    for (const sg of spec.segments) {
      if (!Number.isInteger(sg.frames) || sg.frames < 1) throw bad('segment frames')
      n += sg.frames
      if (sg.kind === 'video') {
        if (typeof sg.mediaId !== 'string' || !rt.project.media?.[sg.mediaId]) throw bad('media')
        if (!Number.isFinite(sg.sourceTimeUs) || sg.sourceTimeUs < 0) throw bad('source time')
        if (sg.place != null) {
          const pl = sg.place
          const fin = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100
          if (!pl || typeof pl !== 'object' || !fin(pl.w) || !fin(pl.h) || pl.w <= 0 || pl.h <= 0 || pl.w > 20 || pl.h > 20) throw bad('placement')
          if (!Array.isArray(pl.x) || !Array.isArray(pl.y) || pl.x.length !== sg.frames || pl.y.length !== sg.frames || !pl.x.every(fin) || !pl.y.every(fin)) throw bad('placement')
          if (typeof pl.background !== 'string' || !/^#[0-9a-f]{6}$/i.test(pl.background)) pl.background = '#000000'
        }
      } else if (sg.kind === 'color') {
        if (typeof sg.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(sg.color)) sg.color = '#000000'
      } else if (sg.kind === 'render') {
        const part = rt.renderParts[renders++]
        if (!part || !part.done || part.frames !== sg.frames || part.width !== spec.width || part.height !== spec.height) throw bad('rendered frames')
      } else throw bad('segment kind')
    }
    if (renders !== rt.renderParts.length) throw bad('rendered parts')
    if (n !== rt.plan.frames) throw bad('segment frame count')
    n = 0
    for (const o of spec.overlays) {
      if (!Number.isInteger(o.frames) || o.frames < 1 || !Number.isInteger(o.image) || !rt.overlayFiles[o.image]) throw bad('overlay')
      n += o.frames
    }
    if (spec.overlays.length && n !== rt.plan.frames) throw bad('overlay frame count')
    if (spec.blurStates != null || spec.blurs != null) {
      const states = spec.blurStates
      if (!Array.isArray(states) || !Array.isArray(spec.blurs) || states.length > 64) throw bad('blur regions')
      for (const st of states) {
        if (!st || !Array.isArray(st.stages) || st.stages.length > 16) throw bad('blur regions')
        for (const g of st.stages) {
          const int = (v: unknown) => Number.isInteger(v) && (v as number) >= 0
          if (!int(g.image) || !rt.overlayFiles[g.image] || !int(g.x) || !int(g.y) || !int(g.w) || !int(g.h) || g.w < 2 || g.h < 2 || g.x + g.w > spec.width || g.y + g.h > spec.height) throw bad('blur region')
          if (!(typeof g.sigma === 'number' && g.sigma > 0 && g.sigma <= 1000)) throw bad('blur strength')
        }
      }
      n = 0
      for (const b of spec.blurs) {
        if (!Number.isInteger(b.frames) || b.frames < 1 || !Number.isInteger(b.state) || b.state < -1 || b.state >= states.length) throw bad('blur timeline')
        n += b.frames
      }
      if (spec.blurs.length > 100_000 || n !== rt.plan.frames) throw bad('blur frame count')
    }
    if (spec.hdrLuts != null || spec.hdrLutOf != null) {
      const luts = spec.hdrLuts
      if (!Array.isArray(luts) || luts.length > 16 || !spec.hdrLutOf || typeof spec.hdrLutOf !== 'object') throw bad('tone-map table')
      for (const l of luts) {
        if (!l || !Number.isInteger(l.size) || l.size < 2 || l.size > 65 || !(l.data instanceof Uint8Array) || l.data.byteLength !== l.size ** 3 * 3 || (l.smoothChroma != null && typeof l.smoothChroma !== 'boolean')) throw bad('tone-map table')
      }
      for (const v of Object.values(spec.hdrLutOf)) if (!Number.isInteger(v) || v < 0 || v >= luts.length) throw bad('tone-map table')
    }
    return spec
  }

  /**
   * Direct render (main/export/direct.ts): FFmpeg decodes the sources and
   * composites the overlay PNGs; no frames cross IPC. Finishes the job.
   */
  async workerDirect(sender: WebContents, jobId: unknown, specIn: unknown): Promise<'done' | 'cancelled' | { fallback: string }> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return 'cancelled'
    const spec = this.validateDirect(rt, specIn)
    const sources: Record<string, { path: string; probe: SourceProbe }> = {}
    for (const sg of spec.segments) {
      if (sg.kind !== 'video' || sources[sg.mediaId]) continue
      const m = rt.project.media![sg.mediaId]
      // Same file the frame renderer decodes (core/model/mediaPaths.ts previewSourcePath).
      const path = [m.convertedPath, m.path].find((p): p is string => !!p && existsSync(p))
      if (!path) return { fallback: 'source file not found' }
      try {
        const probe = await probeSource(path)
        if (probe.hdr) {
          if (probe.transfer !== 'hlg') return { fallback: 'HDR (PQ) footage' }
          if (probe.matrix !== 'bt2020' || probe.fullRange) return { fallback: 'HDR footage with unusual colour signalling' }
          if (spec.hdrLutOf?.[sg.mediaId] == null) return { fallback: 'HDR footage (could not sample its tone mapping)' }
        } else if (probe.matrix === 'bt2020') return { fallback: 'BT.2020 footage' }
        if (probe.rotate == null) return { fallback: 'unusual video rotation' }
        sources[sg.mediaId] = { path, probe }
      } catch (err) {
        return { fallback: `could not read ${basename(path)}: ${err instanceof Error ? err.message : String(err)}` }
      }
    }
    if (rt.cancelled) return 'cancelled'
    spec.segments = refineSegments(spec, sources)
    if (spec.segments.length > MAX_DIRECT_INPUTS) return { fallback: 'too many cuts' }
    if (process.env.CREATORLAND_DEBUG_EXPORT) console.log('[export] direct segments:', spec.segments.length)
    let listPath: string | null = null
    if (spec.overlays.some((o) => o.image >= 0) && rt.overlayDir) {
      listPath = join(rt.overlayDir, 'overlays.ffconcat')
      writeFileSync(listPath, overlayConcatList(spec, rt.overlayFiles))
    }
    const hlgLuts: Record<string, HlgLut> = {}
    for (const [mediaId, { probe }] of Object.entries(sources)) {
      const li = spec.hdrLutOf?.[mediaId]
      const lut = li != null ? spec.hdrLuts?.[li] : undefined
      if (!probe.hdr || !lut) continue
      const dir = this.jobDir(rt)
      const file = join(dir, `hlg_${li}.cube`)
      if (!existsSync(file)) writeFileSync(file, hlgLutCube(lut.size, lut.data))
      hlgLuts[mediaId] = { file, smoothChroma: lut.smoothChroma === true }
    }
    await this.finishAudio(rt)
    let graph: ReturnType<typeof buildDirectGraph>
    try {
      graph = buildDirectGraph(
        spec,
        sources,
        listPath,
        rt.renderParts.map((r) => r.path),
        hlgLuts,
        rt.overlayFiles
      )
    } catch (err) {
      return { fallback: err instanceof Error ? err.message : String(err) }
    }
    // Per-frame camera paths go into the command line (macOS allows ~1 MB of arguments).
    if (graph.filter.length > 600_000) return { fallback: 'camera paths too long for one FFmpeg command' }
    // Hardware encoder first; if FFmpeg fails with it, once more with the software encoder;
    // if that fails too the frame renderer takes over (never lose an export to the fast path).
    for (;;) {
      let enc: Awaited<ReturnType<ExportManager['encodePlan']>>
      try {
        enc = await this.encodePlan(rt, { renderWidth: spec.width, renderHeight: spec.height, audioRawPath: rt.audioPath ?? undefined, direct: graph })
      } catch (err) {
        return { fallback: err instanceof Error ? err.message : String(err) }
      }
      const { plan } = enc
      const runNotes = [...(typeof spec.note === 'string' ? [spec.note.slice(0, 300)] : []), ...plan.notes]
      rt.job.videoEncoder = plan.videoEncoder
      rt.job.audioEncoder = plan.audioEncoder
      rt.job.notes = [...rt.job.notes, ...runNotes]
      rt.job.summary = plan.summary
      if (process.env.CREATORLAND_DEBUG_EXPORT) console.log('[export] direct render:', JSON.stringify(spec.segments), enc.args.join(' '))
      // 'fail-direct' makes FFmpeg reject the command (tests the hand-back to the frame renderer).
      const res = await this.runDirect(rt, ['-progress', 'pipe:1', '-nostats', ...(process.env.CREATORLAND_DEBUG_EXPORT === 'fail-direct' ? ['-no_such_option'] : []), ...enc.args])
      if (rt.cancelled || this.running !== rt) return 'cancelled'
      if (res.code === 0) break
      const why = this.ffmpegError(rt, res.code)
      console.warn('[export] direct render failed:', why)
      this.resetRun(rt, runNotes)
      this.emit(rt, true)
      if (enc.hardware && !rt.softwareOnly) {
        rt.softwareOnly = true
        continue
      }
      return { fallback: `FFmpeg could not render this timeline directly: ${why.slice(0, 220)}` }
    }
    rt.job.state = 'finishing'
    this.completeOutput(rt)
    return 'done'
  }

  /** Run FFmpeg for a direct render, following its `-progress` output. */
  private runDirect(rt: Runtime, args: string[]): Promise<{ code: number | null; signal: string | null }> {
    const proc = spawnFfmpeg(args)
    rt.ffmpeg = proc
    proc.stderr?.on('data', (d: Buffer) => {
      rt.stderr = (rt.stderr + d.toString()).slice(-4000)
    })
    proc.stdin?.on('error', () => undefined)
    proc.stdin?.end()
    let buf = ''
    proc.stdout?.on('data', (d: Buffer) => {
      buf += d.toString()
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const l of lines) {
        const m = /^frame=(\d+)/.exec(l)
        if (!m) continue
        rt.job.framesDone = Math.min(rt.plan.frames, Number(m[1]))
        rt.eta.update(rt.job.framesDone, Date.now())
        const base = this.renderShareEnd(rt)
        rt.job.progress = base + (rt.job.framesDone / Math.max(1, rt.plan.frames)) * (0.99 - base)
        rt.job.renderFps = rt.eta.rate()
        rt.job.etaSec = rt.eta.eta(rt.plan.frames)
        this.emit(rt)
      }
    })
    rt.ffmpegExit = new Promise((resolve) => {
      proc.on('error', (err) => {
        rt.stderr += `\n${err.message}`
        resolve({ code: -1, signal: null })
      })
      proc.on('close', (code, signal) => resolve({ code, signal }))
    })
    rt.eta.reset()
    this.emit(rt, true)
    return rt.ffmpegExit
  }

  /** One RGBA frame. Resolves once FFmpeg accepted it (back-pressure). Returns false when cancelled. */
  async workerFrame(sender: WebContents, jobId: unknown, data: unknown): Promise<boolean | 'restart'> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    if (rt.restart) return 'restart'
    const stdin = rt.ffmpeg?.stdin
    if (stdin?.destroyed && rt.hardwareRun && !rt.softwareOnly) {
      // FFmpeg is going down: wait for its exit handler, which may ask for a software retry.
      await rt.ffmpegExit
      await Promise.resolve()
      if (rt.restart) return 'restart'
    }
    if (!stdin || stdin.destroyed) throw new Error(this.ffmpegError(rt, null))
    if (!(data instanceof Uint8Array)) throw new Error('Invalid frame')
    const store = rt.frameStore
    // Listen for the store's 'drain' right away: it can fire while we wait for the encoder.
    const storeDrained = store && !this.storeFrame(store, data) ? Promise.race([once(store.proc.stdin!, 'drain'), store.exit]) : null
    if (!stdin.write(data)) {
      await Promise.race([once(stdin, 'drain'), rt.ffmpegExit])
      await Promise.resolve() // let the exit handler decide between retry and failure first
      if (rt.restart) return 'restart'
    }
    if (store && rt.frameStore === store) {
      if (storeDrained) await storeDrained
      if (--store.remaining === 0) await this.finishFrameStore(rt, store)
    }
    rt.job.framesDone += 1
    const now = Date.now()
    rt.eta.update(rt.job.framesDone, now)
    const base = rt.plan.hasAudio ? 0.05 : 0
    rt.job.progress = base + (rt.job.framesDone / Math.max(1, rt.plan.frames)) * (0.99 - base)
    rt.job.renderFps = rt.eta.rate()
    rt.job.etaSec = rt.eta.eta(rt.plan.frames)
    this.emit(rt)
    return !rt.cancelled
  }

  /**
   * EX-029, frame-by-frame export: the next `frames` frames form a heavy segment with content
   * key `key`. If an earlier export kept it, decode its lossless RGBA straight into the encoder
   * ('reused'); else 'miss', and with `store` tee the frames the worker sends into a new file.
   */
  async workerFrameSegment(sender: WebContents, jobId: unknown, key: unknown, frames: unknown, store: unknown): Promise<'reused' | 'miss' | 'restart' | false> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return false
    if (rt.restart) return 'restart'
    if (!Number.isInteger(frames) || (frames as number) < 1 || (frames as number) > rt.plan.frames) throw new Error('Invalid segment frames')
    const n = frames as number
    const size = rt.frameSize
    const stdin = rt.ffmpeg?.stdin
    if (!size || !stdin || stdin.destroyed || !isCacheKey(key)) return 'miss'
    // A segment still being kept was cut short (should not happen): drop it.
    this.dropFrameStore(rt)
    const found = findRendered('export', key)
    if (found) {
      const fed = await this.feedStoredFrames(rt, found, n * size.width * size.height * 4)
      if (fed === 'restart' || fed === false) return fed
      if (fed === 'ok') {
        rt.framesReused += n
        rt.segmentsReused += 1
        rt.job.framesDone += n
        const now = Date.now()
        rt.eta.update(rt.job.framesDone, now)
        const base = rt.plan.hasAudio ? 0.05 : 0
        rt.job.progress = base + (rt.job.framesDone / Math.max(1, rt.plan.frames)) * (0.99 - base)
        rt.job.renderFps = rt.eta.rate()
        rt.job.etaSec = rt.eta.eta(rt.plan.frames)
        this.emit(rt)
        return rt.cancelled ? false : 'reused'
      }
      // Unreadable file (nothing was sent): forget it and render the segment.
      safeUnlink(found)
    }
    if (store === true) this.startFrameStore(rt, key, n, size)
    return 'miss'
  }

  /**
   * Stream a stored segment's RGBA frames into the encoder (with back-pressure; a 2 s
   * segment can be hundreds of MB). Files are only renamed into place after FFmpeg wrote
   * them completely, so a short or failed decode means a damaged disk: the file is removed
   * and the export fails rather than writing a wrong picture ('bad' if nothing was sent).
   */
  private async feedStoredFrames(rt: Runtime, file: string, bytes: number): Promise<'ok' | 'bad' | 'restart' | false> {
    const stdin = rt.ffmpeg?.stdin
    if (!stdin || stdin.destroyed) throw new Error(this.ffmpegError(rt, null))
    const dec = spawnFfmpeg(storedFramesReadArgs(file))
    let got = 0
    let over = false
    let err = ''
    dec.stderr?.on('data', (d: Buffer) => (err = (err + d).slice(-1000)))
    const out = dec.stdout!
    out.on('data', (d: Buffer) => {
      if (over) return
      if (got + d.length > bytes) {
        over = true
        dec.kill('SIGKILL')
        return
      }
      got += d.length
      if (!stdin.write(d)) {
        out.pause()
        void Promise.race([once(stdin, 'drain'), rt.ffmpegExit]).then(() => out.resume())
      }
    })
    const code = await new Promise<number | null>((resolve) => {
      dec.on('error', () => resolve(-1))
      dec.on('close', (c) => resolve(c))
    })
    await Promise.resolve()
    if (rt.restart) return 'restart'
    if (rt.cancelled) return false
    if (code === 0 && !over && got === bytes) return 'ok'
    console.warn(`[export] stored segment unusable (exit ${code}, ${got} of ${bytes} bytes): ${file} ${err.trim()}`)
    if (got === 0) return 'bad'
    safeUnlink(file)
    throw new Error('A stored render of this timeline was damaged and has been removed. Export again.')
  }

  private startFrameStore(rt: Runtime, key: string, frames: number, size: { width: number; height: number }): void {
    try {
      const tmp = renderCacheTempPath('export', key)
      rmSync(tmp, { force: true })
      const proc = spawnFfmpeg(storedFramesArgs(size.width, size.height, rt.plan.fps, tmp))
      proc.stdin?.on('error', () => undefined)
      proc.stderr?.resume()
      const exit = new Promise<number | null>((resolve) => {
        proc.on('error', () => resolve(-1))
        proc.on('close', (c) => resolve(c))
      })
      rt.frameStore = { proc, tmp, key, remaining: frames, exit }
    } catch (err) {
      console.warn('[export] could not keep segment:', err instanceof Error ? err.message : String(err))
    }
  }

  /** Write one frame to the store; false = its pipe is full (wait for drain). */
  private storeFrame(store: NonNullable<Runtime['frameStore']>, data: Uint8Array): boolean {
    const st = store.proc.stdin
    if (!st || st.destroyed) return true
    return st.write(data)
  }

  private async finishFrameStore(rt: Runtime, store: NonNullable<Runtime['frameStore']>): Promise<void> {
    rt.frameStore = null
    store.proc.stdin?.end()
    const code = await store.exit
    try {
      if (code !== 0) throw new Error(`FFmpeg exit ${code}`)
      renameSync(store.tmp, renderCachePath('export', store.key))
      pruneRenderCache('export', new Set([renderCachePath('export', store.key)]))
    } catch (err) {
      safeUnlink(store.tmp)
      console.warn('[export] could not keep segment:', err instanceof Error ? err.message : String(err))
    }
  }

  /** Abandon a segment being kept (cancel, failure, restart). */
  private dropFrameStore(rt: Runtime): void {
    const store = rt.frameStore
    if (!store) return
    rt.frameStore = null
    store.proc.kill('SIGKILL')
    void store.exit.then(() => safeUnlink(store.tmp))
  }

  async workerFinish(sender: WebContents, jobId: unknown): Promise<void | 'restart'> {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return
    if (rt.restart) return 'restart'
    rt.job.state = 'finishing'
    rt.job.etaSec = null
    this.emit(rt, true)
    rt.ffmpeg?.stdin?.end()
    const res = (await rt.ffmpegExit) ?? { code: -1, signal: null }
    if (rt.cancelled || this.running !== rt) return
    if (res.code !== 0 && rt.hardwareRun && !rt.softwareOnly && rt.plan.hasVideo) {
      console.warn('[export] hardware encoder failed, retrying with software:', this.ffmpegError(rt, res.code))
      rt.softwareOnly = true
      rt.restart = true
      rt.job.state = 'rendering'
      return 'restart'
    }
    if (res.code !== 0) return this.fail(rt, this.ffmpegError(rt, res.code))
    if (rt.framesReused) rt.job.notes.push(`${rt.framesReused} of ${rt.plan.frames} frames (${rt.segmentsReused} effect section${rt.segmentsReused === 1 ? '' : 's'}) reused from the render cache.`)
    this.completeOutput(rt)
  }

  /** FFmpeg finished OK: record the output and close the job. */
  private completeOutput(rt: Runtime): void {
    const files = rt.target === rt.job.outputPath ? [rt.job.outputPath] : sequenceFiles(rt.job.outputPath)
    if (!files.length || !files.every((f) => existsSync(f))) return this.fail(rt, 'FFmpeg finished but wrote no output')
    rt.job.outputFiles = files
    rt.job.fileSize = files.reduce((n, f) => n + statSync(f).size, 0)
    const cover = rt.job.settings.coverImagePath
    if (cover && rt.job.settings.coverSidecar) {
      // "<name>-cover.jpg" next to the video (never over an existing file of another export).
      const ext = extname(rt.job.outputPath)
      const side = `${rt.job.outputPath.slice(0, rt.job.outputPath.length - ext.length)}-cover.jpg`
      try {
        writeFileSync(side, readFileSync(cover))
        rt.job.outputFiles = [...files, side]
      } catch (e) {
        rt.job.notes.push(`Cover image not saved: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    rt.job.progress = 1
    rt.job.framesDone = rt.plan.frames
    this.cleanupRuntime(rt)
    this.finalize(rt, 'done')
  }

  workerFail(sender: WebContents, jobId: unknown, message: unknown): void {
    const rt = this.workerJob(sender, jobId)
    if (!rt) return
    this.fail(rt, typeof message === 'string' ? message.slice(0, 500) : 'Export failed')
  }

  // ---------------------------------------------------------------- internals

  private ffmpegError(rt: Runtime, code: number | null): string {
    const tail = rt.stderr.trim().split('\n').slice(-3).join(' ')
    return `Encoding failed${code != null ? ` (FFmpeg exit ${code})` : ''}${tail ? `: ${tail}` : ''}`
  }

  private fail(rt: Runtime, error: string): void {
    if (this.running !== rt || rt.job.state === 'done' || rt.job.state === 'failed' || rt.job.state === 'cancelled') return
    rt.job.error = error
    this.abort(rt, 'failed')
  }

  /** Stop everything for a running job, delete partial output, record it. */
  private abort(rt: Runtime, state: 'failed' | 'cancelled'): void {
    if (rt.renderProc && rt.renderProc.exitCode == null) {
      rt.renderProc.stdin?.destroy()
      rt.renderProc.kill('SIGKILL')
    }
    if (rt.ffmpeg && rt.ffmpeg.exitCode == null) {
      rt.ffmpeg.stdin?.destroy()
      rt.ffmpeg.kill('SIGKILL')
    }
    const files = rt.target === rt.job.outputPath ? [rt.job.outputPath] : sequenceFiles(rt.job.outputPath)
    const remove = () => files.forEach(safeUnlink)
    remove()
    void rt.ffmpegExit?.then(remove)
    this.cleanupRuntime(rt)
    this.finalize(rt, state)
  }

  private cleanupRuntime(rt: Runtime): void {
    this.dropFrameStore(rt)
    if (rt.audioFd != null) {
      try {
        closeSync(rt.audioFd)
      } catch {
        /* ignore */
      }
      rt.audioFd = null
    }
    if (rt.audioPath) safeUnlink(rt.audioPath)
    if (rt.job.settings.subtitlePath) safeUnlink(rt.job.settings.subtitlePath)
    if (rt.overlayDir) {
      try {
        rmSync(rt.overlayDir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
      rt.overlayDir = null
    }
    const w = rt.worker
    rt.worker = null
    if (w && !w.isDestroyed()) setImmediate(() => !w.isDestroyed() && w.destroy())
  }

  private finalize(rt: Runtime, state: 'done' | 'failed' | 'cancelled'): void {
    rt.job.state = state
    rt.job.finishedAt = Date.now()
    rt.job.etaSec = null
    this.history = addToHistory(this.history, { ...rt.job })
    saveHistory(this.history)
    this.emit(rt, true)
    if (state !== 'cancelled') notifyExportFinished(rt.job)
    if (this.running === rt) {
      this.running = null
      this.pump()
    }
    this.updatePowerBlock()
  }

  private emit(rt: Runtime, force = false): void {
    const now = Date.now()
    if (!force && now - rt.lastEmit < 100) return
    rt.lastEmit = now
    const workers = new Set([this.running?.workerId].filter((x): x is number => x != null))
    // Dock / taskbar progress follows the running job.
    const active = this.running && this.running.job.state !== 'done' && this.running.job.state !== 'failed' && this.running.job.state !== 'cancelled'
    showExportProgress(active ? this.running!.job.progress : null, this.queue.length, workers)
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed() || workers.has(w.webContents.id)) continue
      w.webContents.send(IPC.exportUpdate, { ...rt.job })
    }
  }

  private shutdown(): void {
    for (const rt of this.queue.splice(0)) rt.cancelled = true
    if (this.running) {
      this.running.cancelled = true
      this.abort(this.running, 'cancelled')
    }
  }
}

