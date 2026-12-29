/**
 * Screen and camera recording (MI-023 / MI-024).
 *
 * The renderer records with MediaRecorder (WebM VP8/VP9 + Opus) and streams
 * the chunks here (`record:begin` → `record:chunk`… → `record:finish`), so a
 * long take never sits in memory. `finish` converts the WebM to an editable
 * MP4 (H.264 yuv420p BT.709 tagged, constant frame rate, AAC 48 kHz with
 * `aresample=async` so the sound stays in sync with the picture) in
 * <projects root>/Recordings, allowlists it and returns its path; the renderer
 * imports it and places it at the playhead.
 *
 * A session records up to three takes at once (screen, camera, voice; see
 * core/media/takePlacement.ts), each its own file.
 *
 * Screen capture: Chromium's getDisplayMedia asks main for a source
 * (`setDisplayMediaRequestHandler`); the renderer picks one first from
 * `record:sources` (desktopCapturer) with `record:selectSource`.
 */
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { desktopCapturer, session, systemPreferences } from 'electron'
import { exportCapabilities } from '../export/encoders'
import { runTool, spawnFfmpeg } from '../services/ffmpeg'
import { allowPath } from './pathPolicy'
import { recordingsDir } from './audioTools'
import type { CaptureKind, CaptureSource, MicAccess } from '../../shared/ipc'

const MAX_BYTES = 8 * 1024 * 1024 * 1024
const OUT_FPS = 30

interface Take {
  tmp: string
  stream: WriteStream
  bytes: number
  kind: CaptureKind
}
const takes = new Map<string, Take>()
let seq = 0
let pendingSource: string | null = null

function stamp(d = new Date()): string {
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`
}

/** Screens and windows that can be recorded, with small thumbnails. */
export async function captureSources(ownWindowId?: string): Promise<CaptureSource[]> {
  const get = () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 240, height: 135 }, fetchWindowIcons: false })
  let list = await get()
  // The capturer can come up empty the first time (seen with X11 screen capture); ask again before reporting none.
  for (let i = 0; i < 3 && !list.length; i++) {
    await new Promise((r) => setTimeout(r, 400))
    list = await get()
  }
  // CreatorLand's own window hides while recording, so it can't be the source.
  return list.filter((s) => s.id !== ownWindowId).map((s) => ({ id: s.id, name: s.name || (s.id.startsWith('screen') ? 'Screen' : 'Window'), kind: s.id.startsWith('screen') ? 'screen' : 'window', thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }))
}

export function selectCaptureSource(id: unknown): boolean {
  if (typeof id !== 'string' || !id) return false
  pendingSource = id
  return true
}

/** Answer getDisplayMedia with the source the user picked (once). */
export function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(async (req, cb) => {
    const id = pendingSource
    pendingSource = null
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      const src = sources.find((s) => s.id === id) ?? (id === null ? undefined : sources.find((s) => s.id.startsWith('screen')))
      if (!src) return cb({})
      // 'loopback' = the computer's own sound. On macOS 14.2+ it needs NSAudioCaptureUsageDescription
      // (electron-builder.yml) and the System Audio Recording permission; denied = the track arrives ended.
      cb(req.audioRequested ? { video: src, audio: 'loopback' } : { video: src })
    } catch {
      cb({})
    }
  })
}

export async function captureAccess(kind: unknown): Promise<MicAccess> {
  if (process.platform !== 'darwin') return 'granted'
  if (kind === 'screen') return systemPreferences.getMediaAccessStatus('screen') as MicAccess
  const media = kind === 'camera' ? 'camera' : 'microphone'
  const status = systemPreferences.getMediaAccessStatus(media)
  if (status === 'granted' || status === 'denied' || status === 'restricted') return status
  return (await systemPreferences.askForMediaAccess(media)) ? 'granted' : 'denied'
}

export async function beginTake(kind: unknown): Promise<string> {
  if (kind !== 'screen' && kind !== 'camera' && kind !== 'audio') throw new Error('Unknown recording kind')
  const dir = recordingsDir()
  await mkdir(dir, { recursive: true })
  const id = `take${++seq}`
  const tmp = join(dir, `.${kind}-${process.pid}-${Date.now()}-${seq}.webm`)
  const stream = createWriteStream(tmp)
  takes.set(id, { tmp, stream, bytes: 0, kind })
  return id
}

export async function appendTake(id: unknown, bytes: unknown): Promise<void> {
  const t = typeof id === 'string' ? takes.get(id) : undefined
  if (!t) throw new Error('No recording in progress')
  if (!(bytes instanceof Uint8Array)) throw new Error('Invalid recording data')
  t.bytes += bytes.byteLength
  if (t.bytes > MAX_BYTES) {
    await cancelTake(id)
    throw new Error('The recording is too large')
  }
  await new Promise<void>((res, rej) => t.stream.write(bytes, (e) => (e ? rej(e) : res())))
}

export async function cancelTake(id: unknown): Promise<void> {
  const t = typeof id === 'string' ? takes.get(id) : undefined
  if (!t) return
  takes.delete(id as string)
  await new Promise<void>((res) => t.stream.end(() => res()))
  await rm(t.tmp, { force: true })
}

export interface TranscodeOptions {
  /** Frame size of the recording; null = no picture (voice-only take). */
  size: { width: number; height: number } | null
  /** The recording is tagged BT.709; untagged ones (VP8 from RGB pixels) hold BT.601 values. */
  bt709: boolean
  hasAudio: boolean
  /** How long the take recorded, in seconds (null = as long as the file). */
  duration: number | null
  hardware: boolean
}

/** FFmpeg arguments that turn a MediaRecorder file into the editable MP4 (voice-only: WAV). */
export function captureTranscodeArgs(input: string, output: string, o: TranscodeOptions): string[] {
  const head = ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', '-fflags', '+genpts', '-i', input]
  const audioFilter = ['-af', 'aresample=async=1:first_pts=0', '-ar', '48000']
  if (!o.size) return [...head, '-map', '0:a:0', '-vn', ...audioFilter, '-c:a', 'pcm_s16le', output]
  const w = Math.max(2, Math.floor(o.size.width / 2) * 2)
  const h = Math.max(2, Math.floor(o.size.height / 2) * 2)
  const vf = [
    // One even size for the whole file: a recorded window may be resized mid-take.
    `scale=${w}:${h}:force_original_aspect_ratio=decrease:in_color_matrix=${o.bt709 ? 'bt709' : 'bt601'}:out_color_matrix=bt709:out_range=tv,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    `fps=${OUT_FPS}`,
    // A still screen sends no frames: hold the last one until recording stopped.
    ...(o.duration ? ['tpad=stop=-1:stop_mode=clone'] : []),
    'format=yuv420p'
  ].join(',')
  return [
    ...head,
    '-map', '0:v:0', ...(o.hasAudio ? ['-map', '0:a:0'] : []),
    '-vf', vf,
    ...(o.duration ? ['-t', o.duration.toFixed(3)] : []),
    ...(o.hardware ? ['-c:v', 'h264_videotoolbox', '-q:v', '75', '-profile:v', 'high', '-allow_sw', '0'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18']),
    '-g', String(OUT_FPS * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    ...(o.hasAudio ? [...audioFilter, '-c:a', 'aac', '-b:a', '192k'] : []),
    '-movflags', '+faststart',
    output
  ]
}

async function probeTake(file: string): Promise<Pick<TranscodeOptions, 'size' | 'hasAudio' | 'bt709'>> {
  const out = await runTool('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,color_space', '-of', 'json', file], { timeoutMs: 60_000 })
  const streams = (JSON.parse(out) as { streams?: { codec_type: string; color_space?: string; width?: number; height?: number }[] }).streams ?? []
  const v = streams.find((s) => s.codec_type === 'video')
  return { size: v?.width && v.height ? { width: v.width, height: v.height } : null, bt709: v?.color_space === 'bt709', hasAudio: streams.some((s) => s.codec_type === 'audio') }
}

function transcode(args: string[], duration: number | null, onProgress: (ratio: number) => void): Promise<void> {
  return new Promise((res, rej) => {
    const p = spawnFfmpeg(args)
    let err = ''
    p.stderr?.on('data', (d) => (err = (err + d).slice(-4000)))
    p.stdout?.on('data', (d) => {
      const us = Number(/out_time_us=(\d+)/.exec(String(d))?.[1])
      if (duration && Number.isFinite(us)) onProgress(Math.min(1, us / 1e6 / duration))
    })
    p.on('error', rej)
    p.on('close', (code) => (code === 0 ? res() : rej(new Error(err.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited with ${code}`))))
  })
}

const LABELS: Record<CaptureKind, string> = { screen: 'Screen recording', camera: 'Camera', audio: 'Microphone' }

export async function finishTake(id: unknown, durationMs: unknown, onProgress: (ratio: number) => void = () => undefined): Promise<string> {
  const t = typeof id === 'string' ? takes.get(id) : undefined
  if (!t) throw new Error('No recording in progress')
  takes.delete(id as string)
  await new Promise<void>((res) => t.stream.end(() => res()))
  if (t.bytes === 0) {
    await rm(t.tmp, { force: true })
    throw new Error('The recording is empty')
  }
  const dir = recordingsDir()
  const ext = t.kind === 'audio' ? 'wav' : 'mp4'
  const name = `${LABELS[t.kind]} ${stamp()}`
  let base = name
  for (let i = 2; await stat(join(dir, `${base}.${ext}`)).catch(() => null); i++) base = `${name} (${i})`
  const out = join(dir, `${base}.${ext}`)
  try {
    const duration = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : null
    const probed = await probeTake(t.tmp)
    if (t.kind === 'audio' ? !probed.hasAudio : !probed.size) throw new Error(t.kind === 'audio' ? 'no sound was recorded' : 'no picture was recorded')
    const opts = { ...probed, ...(t.kind === 'audio' ? { size: null } : {}), duration }
    // The Mac's hardware encoder finishes long takes many times faster; software when it can't (e.g. very large displays).
    const hardware = !!opts.size && (await exportCapabilities()).hardware.includes('h264_videotoolbox')
    try {
      await transcode(captureTranscodeArgs(t.tmp, out, { ...opts, hardware }), duration, onProgress)
    } catch (e) {
      if (!hardware) throw e
      await transcode(captureTranscodeArgs(t.tmp, out, { ...opts, hardware: false }), duration, onProgress)
    }
    // A source that never sent a frame still has a video header; don't pass that off as a recording.
    if (opts.size && !(await probeTake(out)).size) throw new Error('no picture was recorded')
  } catch (e) {
    // Never lose what was recorded: keep the raw file where the user can find it.
    await rm(out, { force: true })
    const raw = join(dir, `${base} (raw).webm`)
    await rename(t.tmp, raw)
    throw new Error(`${e instanceof Error ? e.message : e}. The unconverted recording was kept: ${raw}`)
  }
  await rm(t.tmp, { force: true })
  allowPath(out)
  return out
}
