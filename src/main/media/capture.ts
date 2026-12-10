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
 * Screen capture: Chromium's getDisplayMedia asks main for a source
 * (`setDisplayMediaRequestHandler`); the renderer picks one first from
 * `record:sources` (desktopCapturer) with `record:selectSource`.
 */
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { desktopCapturer, session, systemPreferences } from 'electron'
import { runTool } from '../services/ffmpeg'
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
export async function captureSources(): Promise<CaptureSource[]> {
  const get = () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 240, height: 135 }, fetchWindowIcons: false })
  let list = await get()
  // The capturer can come up empty the first time (seen with X11 screen capture); ask again before reporting none.
  for (let i = 0; i < 3 && !list.length; i++) {
    await new Promise((r) => setTimeout(r, 400))
    list = await get()
  }
  return list.map((s) => ({ id: s.id, name: s.name || (s.id.startsWith('screen') ? 'Screen' : 'Window'), kind: s.id.startsWith('screen') ? 'screen' : 'window', thumbnail: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }))
}

export function selectCaptureSource(id: unknown): boolean {
  if (typeof id !== 'string' || !id) return false
  pendingSource = id
  return true
}

/** Answer getDisplayMedia with the source the user picked (once). */
export function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    const id = pendingSource
    pendingSource = null
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      const src = sources.find((s) => s.id === id) ?? (id === null ? undefined : sources.find((s) => s.id.startsWith('screen')))
      if (!src) return cb({})
      cb({ video: src })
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
  if (kind !== 'screen' && kind !== 'camera') throw new Error('Unknown recording kind')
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

/** FFmpeg arguments that turn a MediaRecorder WebM into the editable MP4. */
export function captureTranscodeArgs(input: string, output: string, hasAudio: boolean): string[] {
  return [
    '-v', 'error', '-nostdin', '-y',
    '-fflags', '+genpts',
    '-i', input,
    '-map', '0:v:0', ...(hasAudio ? ['-map', '0:a:0'] : []),
    // Even dimensions for yuv420p; constant frame rate for smooth editing.
    '-vf', `scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=${OUT_FPS},format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', String(OUT_FPS * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    ...(hasAudio ? ['-af', 'aresample=async=1:first_pts=0', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000'] : []),
    '-movflags', '+faststart',
    output
  ]
}

async function hasAudioStream(file: string): Promise<boolean> {
  try {
    const out = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { timeoutMs: 60_000 })
    return out.trim().length > 0
  } catch {
    return false
  }
}

export async function finishTake(id: unknown): Promise<string> {
  const t = typeof id === 'string' ? takes.get(id) : undefined
  if (!t) throw new Error('No recording in progress')
  takes.delete(id as string)
  await new Promise<void>((res) => t.stream.end(() => res()))
  try {
    if (t.bytes === 0) throw new Error('The recording is empty')
    const dir = recordingsDir()
    const label = t.kind === 'screen' ? 'Screen recording' : 'Camera'
    let base = `${label} ${stamp()}`
    for (let i = 2; await stat(join(dir, `${base}.mp4`)).catch(() => null); i++) base = `${label} ${stamp()} (${i})`
    const out = join(dir, `${base}.mp4`)
    await runTool('ffmpeg', captureTranscodeArgs(t.tmp, out, await hasAudioStream(t.tmp)), { timeoutMs: 60 * 60_000 })
    allowPath(out)
    return out
  } finally {
    await rm(t.tmp, { force: true })
  }
}
