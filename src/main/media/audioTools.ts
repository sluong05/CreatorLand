/**
 * Audio analysis and voice-over recordings (main process, bundled FFmpeg).
 *
 *  - analyzeLoudness: EBU R128 integrated loudness + true peak of a source
 *    span (with the same denoise/upmix the mix uses), for normalization.
 *  - saveRecording: microphone recordings from the renderer (WebM/Opus from
 *    MediaRecorder) are converted to 48 kHz WAV, so the file has an exact
 *    duration and no encoder delay, and saved in <projects root>/Recordings.
 */
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { detectSpeechRegions, SpeechMeter } from '../../core/audio/speech'
import { basename, extname, join } from 'node:path'
import { projectsRoot } from '../services/appPaths'
import { execFile } from 'node:child_process'
import { binaryPaths, runTool } from '../services/ffmpeg'
import { allowPath } from './pathPolicy'
import { ensurePcm, normalizeProcessing, PCM_CHANNELS, PCM_SAMPLE_RATE, type PcmProcessing } from './audioPcm'

export interface LoudnessResult {
  /** Integrated loudness in LUFS, null for silence. */
  lufs: number | null
  truePeakDb: number
}

/** Parse the JSON block printed by FFmpeg's loudnorm filter (print_format=json). */
export function parseLoudnorm(stderr: string): LoudnessResult {
  const start = stderr.lastIndexOf('{')
  const end = stderr.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('Loudness analysis produced no result')
  const j = JSON.parse(stderr.slice(start, end + 1)) as Record<string, string>
  const num = (v: string | undefined) => (v == null || /inf|nan/i.test(v) ? null : Number(v))
  const lufs = num(j.input_i)
  const tp = num(j.input_tp)
  return { lufs: lufs != null && lufs > -70 ? lufs : null, truePeakDb: tp ?? -Infinity }
}

/** loudnorm prints its report on stderr. */
/**
 * Measure [fromUs, toUs) of the file's audio exactly as the mix hears it: from
 * the decoded PCM cache (48 kHz stereo, mono upmixed, denoise applied).
 * `src` must be allowlisted.
 */
export async function analyzeLoudness(src: string, fromUs: number, toUs: number, proc?: PcmProcessing | null): Promise<LoudnessResult> {
  if (!Number.isFinite(fromUs) || !Number.isFinite(toUs) || fromUs < 0 || toUs <= fromUs) throw new Error('Invalid range')
  const { file } = await ensurePcm(src, normalizeProcessing(proc))
  const args = [
    '-hide_banner', '-nostdin',
    '-f', 's16le', '-ar', String(PCM_SAMPLE_RATE), '-ac', String(PCM_CHANNELS),
    '-ss', (fromUs / 1e6).toFixed(6), '-t', ((toUs - fromUs) / 1e6).toFixed(6),
    '-i', file,
    '-af', 'loudnorm=print_format=json', '-f', 'null', '-'
  ]
  return parseLoudnorm(await runToolStderr(args))
}

const SPEECH_CHUNK_FRAMES = 48_000 * 4

/**
 * Speech spans of a file's whole audio (source µs, flat [start, end, ...]),
 * measured on the raw decoded PCM (core/audio/speech.ts). `src` must be allowlisted.
 */
export async function detectSpeech(src: string): Promise<number[]> {
  return detectSpeechRegions(await speechLevels(src))
}

/** Speech-band level (dBFS) per 20 ms frame of a file's whole audio (core/audio/speech.ts `SpeechMeter`). */
export async function speechLevels(src: string): Promise<number[]> {
  const { file, info } = await ensurePcm(src)
  const meter = new SpeechMeter(PCM_SAMPLE_RATE)
  const fh = await open(file, 'r')
  try {
    const bytesPerFrame = PCM_CHANNELS * 2
    const buf = Buffer.alloc(SPEECH_CHUNK_FRAMES * bytesPerFrame)
    const mono = new Float32Array(SPEECH_CHUNK_FRAMES)
    for (let pos = 0; pos < info.frames; pos += SPEECH_CHUNK_FRAMES) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos * bytesPerFrame)
      const n = Math.floor(bytesRead / bytesPerFrame)
      if (!n) break
      for (let i = 0; i < n; i++) mono[i] = (buf.readInt16LE(i * 4) + buf.readInt16LE(i * 4 + 2)) / 65536
      meter.push(mono.subarray(0, n))
    }
  } finally {
    await fh.close()
  }
  return meter.levels
}

export async function runToolStderr(args: string[]): Promise<string> {
  const bin = binaryPaths().ffmpeg
  if (!bin) throw new Error('ffmpeg binary not found')
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, _out, stderr) => {
      if (err) reject(new Error(`Analysis failed: ${stderr?.toString().trim().split('\n').pop() ?? err.message}`))
      else resolve(stderr.toString())
    })
  })
}

export function recordingsDir(): string {
  return join(projectsRoot(), 'Recordings')
}

function stamp(d = new Date()): string {
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`
}

const MAX_RECORDING_BYTES = 2 * 1024 * 1024 * 1024

/** Convert a recorded blob to WAV in the Recordings folder; returns the (allowlisted) path. */
export async function saveRecording(bytes: Uint8Array, mimeType: string): Promise<string> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new Error('The recording is empty')
  if (bytes.byteLength > MAX_RECORDING_BYTES) throw new Error('The recording is too large')
  const ext = /ogg/i.test(mimeType) ? 'ogg' : /mp4|aac|m4a/i.test(mimeType) ? 'm4a' : 'webm'
  const dir = recordingsDir()
  await mkdir(dir, { recursive: true })
  let base = `Voiceover ${stamp()}`
  for (let i = 2; await stat(join(dir, `${base}.wav`)).catch(() => null); i++) base = `Voiceover ${stamp()} (${i})`
  const tmp = join(dir, `.${base}.${process.pid}.${ext}`)
  const out = join(dir, `${base}.wav`)
  await writeFile(tmp, bytes)
  try {
    await runTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', tmp, '-vn', '-ar', '48000', '-c:a', 'pcm_s16le', out], { timeoutMs: 10 * 60_000 })
  } finally {
    await rm(tmp, { force: true })
  }
  allowPath(out)
  return out
}

/**
 * Extract a video's sound into a lossless FLAC (MI-025 / AU-013), from the
 * decoded PCM the mix plays (so it lines up with the video exactly, late
 * starts and gaps included). Saved in <projects root>/Generated/Audio; the
 * same source gives the same file (reused). `src` must be allowlisted.
 */
export async function extractAudio(src: string): Promise<string> {
  const st = await stat(src)
  const { file, info } = await ensurePcm(src)
  if (info.frames === 0) throw new Error('This file has no sound')
  const dir = join(projectsRoot(), 'Generated', 'Audio')
  await mkdir(dir, { recursive: true })
  const base = basename(src, extname(src)).replace(/[\\/:*?"<>|\0]/g, '_').slice(0, 120) || 'Audio'
  const tag = createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 6)
  const out = join(dir, `${base} (audio ${tag}).flac`)
  if (!(await stat(out).catch(() => null))) {
    const tmp = join(dir, `.${base}.${process.pid}.${Date.now()}.flac`)
    try {
      await runTool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 's16le', '-ar', String(PCM_SAMPLE_RATE), '-ac', String(PCM_CHANNELS), '-i', file, '-c:a', 'flac', '-compression_level', '5', tmp], { timeoutMs: 30 * 60_000 })
      await rename(tmp, out)
    } finally {
      await rm(tmp, { force: true })
    }
  }
  allowPath(out)
  return out
}
