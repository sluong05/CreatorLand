/**
 * Image sequence → one video file (PH-023): numbered stills encoded with FFmpeg
 * at a frame rate, cached under Generated/Sequences (kept with the user's
 * projects, like cutouts). Stills with transparency become VP9 WebM with
 * alpha; the rest H.264 MP4 (BT.709, like the app's own renders).
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { detectImageSequences, sequencePattern } from '../../core/media/imageSequence'
import { projectsRoot } from '../services/appPaths'
import { runTool } from '../services/ffmpeg'

/** Pixel formats with an alpha channel (ffprobe names). */
const ALPHA_FORMATS = /^(rgba|bgra|argb|abgr|ya8|ya16|rgba64|bgra64|yuva|gbrap|pal8)/

/** FFmpeg arguments for a sequence (exported for tests). */
export function sequenceArgs(pattern: string, start: number, fps: number, frames: number, alpha: boolean, out: string): string[] {
  const even = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
  return [
    '-v', 'error', '-y', '-nostdin',
    '-framerate', String(fps), '-start_number', String(start), '-i', pattern,
    '-frames:v', String(frames), '-an',
    ...(alpha
      ? ['-vf', `${even},format=yuva420p`, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '18', '-row-mt', '1', '-auto-alt-ref', '0']
      : ['-vf', `${even}:out_color_matrix=bt709:out_range=tv,format=yuv420p`, '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart']),
    '-r', String(fps),
    out
  ]
}

/**
 * Encode the stills (one numbered run, in order) at `fps`. Returns the video's
 * path; the same frames at the same rate reuse the cached file.
 */
export async function encodeImageSequence(paths: readonly string[], fps: number): Promise<string> {
  if (!(fps >= 1 && fps <= 120)) throw new Error('Invalid frame rate')
  const { sequences } = detectImageSequences(paths)
  if (sequences.length !== 1 || sequences[0].paths.length !== paths.length) throw new Error('These files are not one numbered image sequence')
  const s = sequences[0]
  const stamps = await Promise.all([s.paths[0], s.paths[s.paths.length - 1]].map(async (p) => (await stat(p)).mtimeMs))
  const probe = await runTool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', s.paths[0]], { timeoutMs: 30_000 })
  const alpha = ALPHA_FORMATS.test(probe.trim())
  const dir = join(projectsRoot(), 'Generated', 'Sequences')
  mkdirSync(dir, { recursive: true })
  const h = createHash('sha1').update(JSON.stringify([s.paths, stamps, fps, alpha])).digest('hex').slice(0, 10)
  const base = basename(s.name).replace(/[^\w\- ]+/g, '').slice(0, 60) || 'sequence'
  const out = join(dir, `${base} ${s.paths.length}f ${fps}fps ${h}.${alpha ? 'webm' : 'mp4'}`)
  if (existsSync(out)) return out
  const tmp = `${out}.partial-${process.pid}.${alpha ? 'webm' : 'mp4'}`
  try {
    await runTool('ffmpeg', sequenceArgs(sequencePattern(s), s.start, fps, s.paths.length, alpha, tmp), { timeoutMs: 30 * 60_000 })
    await rename(tmp, out)
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
  return out
}
