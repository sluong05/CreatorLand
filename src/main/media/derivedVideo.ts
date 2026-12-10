/**
 * Derived video renders (core/media/derivedVideo.ts): a span of a video, noise
 * reduced (hqdn3d / nlmeans) and/or motion interpolated (minterpolate, mci) to
 * a higher frame rate for optical-flow slow motion. Run by the media job queue
 * (one at a time, progress, cancellable); preview AND export decode the result.
 *
 * Time axis: the output starts at 0 = the source frame shown at the span start.
 * FFmpeg's accurate input seek drops frames before the seek point, so we seek to
 * just after the previous frame (start − frame + 1 µs) to keep the frame that is
 * on screen at `start`, and ask ffprobe where that frame really is: the file's
 * time 0 is that frame's source time (`startUs` of the result).
 */
import type { ChildProcess } from 'node:child_process'
import type { DenoiseLevel, DerivedVideoSpec } from '../../core/media/derivedVideo'
import { runTool, spawnFfmpeg } from '../services/ffmpeg'

/**
 * FFmpeg filters per noise reduction level. Low/Medium: fast hqdn3d (spatial +
 * temporal, about real time at 1080p); High: non-local means (best, several
 * times slower than real time).
 */
export const DENOISE_FILTERS: Record<DenoiseLevel, string> = {
  low: 'hqdn3d=4:3:6:4.5',
  medium: 'hqdn3d=8:6:12:9',
  high: 'nlmeans=s=5:p=7:r=9'
}

/**
 * Deflicker per level (VE-030): FFmpeg deflicker scales each frame's mean
 * brightness to the arithmetic mean of a moving window of N frames.
 */
export const DEFLICKER_FILTERS: Record<DenoiseLevel, string> = {
  low: 'deflicker=size=5:mode=am',
  medium: 'deflicker=size=9:mode=am',
  high: 'deflicker=size=15:mode=am'
}

/** Motion-compensated interpolation (block motion estimation, bidirectional, overlapped blocks). */
export function flowFilter(fps: number): string {
  return `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff`
}

/** Filter chain for a spec (denoise first so motion search sees a clean picture). */
export function derivedFilter(spec: DerivedVideoSpec): string {
  // Timestamps first: minterpolate's frame grid starts at the first frame, and the output keeps its rate.
  const parts: string[] = ['setpts=PTS-STARTPTS']
  if (spec.deflicker) parts.push(DEFLICKER_FILTERS[spec.deflicker])
  if (spec.denoise) parts.push(DENOISE_FILTERS[spec.denoise])
  if (spec.flowFps) parts.push(flowFilter(spec.flowFps))
  parts.push('format=yuv420p')
  return parts.join(',')
}

/** Full FFmpeg arguments. `seekSec` = input seek, `durSec` = span length. Exported for tests. */
export function derivedArgs(src: string, out: string, spec: DerivedVideoSpec, seekSec: number, durSec: number, gop: number): string[] {
  return [
    '-v', 'error', '-y', '-nostats', '-progress', 'pipe:1',
    ...(seekSec > 0 ? ['-ss', seekSec.toFixed(6)] : []),
    '-i', src,
    '-t', durSec.toFixed(6),
    '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', derivedFilter(spec),
    // Keep every frame the filters make with its own timestamp (no rate conversion).
    '-fps_mode', 'passthrough',
    // High quality (export reads it), short GOP so preview seeks stay quick, BT.709 tags like the app's own renders.
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-g', String(gop), '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart',
    out
  ]
}

export interface DerivedRenderOptions {
  onProgress?: (fraction: number) => void
  setKill?: (kill: () => void) => void
  isCancelled?: () => boolean
}

/** Source time (µs) of the first video frame at or after `fromUs` (ffprobe packet scan), or null. */
export async function firstFrameAtOrAfter(src: string, fromUs: number): Promise<number | null> {
  const from = Math.max(0, fromUs / 1e6)
  const out = await runTool(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${Math.max(0, from - 0.5).toFixed(6)}%+3`, '-show_entries', 'packet=pts_time:format=start_time', '-of', 'csv=p=0', src],
    { timeoutMs: 60_000 }
  ).catch(() => '')
  const lines = out.split('\n').map((l) => l.trim()).filter(Boolean)
  // The format line (start_time) comes last; packet times are absolute, the timeline's source time is relative to it.
  const startTime = Number(lines.length ? lines[lines.length - 1].replace(/,$/, '') : 0)
  const base = Number.isFinite(startTime) && startTime > 0 && startTime < 1e5 ? startTime : 0
  let best: number | null = null
  for (const l of lines.slice(0, -1)) {
    const t = Number(l.replace(/,$/, ''))
    if (!Number.isFinite(t)) continue
    const us = Math.round((t - base) * 1e6)
    if (us >= fromUs - 2 && (best === null || us < best)) best = us
  }
  return best
}

/**
 * Render `spec` for source span [startUs, endUs] of `src` into `out` (.mp4).
 * Returns the source time of the output's time 0.
 */
export async function renderDerived(
  src: string,
  out: string,
  spec: DerivedVideoSpec,
  span: { startUs: number; endUs: number; frameDurUs: number },
  opts: DerivedRenderOptions = {}
): Promise<number> {
  if (opts.isCancelled?.()) throw new Error('cancelled')
  const seekUs = Math.max(0, span.startUs - span.frameDurUs + 1)
  const first = seekUs > 0 ? await firstFrameAtOrAfter(src, seekUs) : 0
  const startUs = first ?? seekUs
  const durUs = Math.max(span.frameDurUs, span.endUs - startUs)
  const gop = Math.max(8, Math.round(spec.flowFps ?? 1e6 / span.frameDurUs) / 2)
  const args = derivedArgs(src, out, spec, seekUs / 1e6, durUs / 1e6, Math.round(gop))
  const proc: ChildProcess = spawnFfmpeg(args)
  opts.setKill?.(() => proc.kill('SIGKILL'))
  let stderr = ''
  proc.stdout!.on('data', (c: Buffer) => {
    const all = [...c.toString().matchAll(/out_time_us=(\d+)/g)]
    if (all.length) opts.onProgress?.(Math.min(0.99, Math.max(0, Number(all[all.length - 1][1]) / durUs)))
  })
  proc.stderr!.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-4000)))
  await new Promise<void>((resolve, reject) => {
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (opts.isCancelled?.()) reject(new Error('cancelled'))
      else if (code === 0) resolve()
      else reject(new Error(stderr.trim().split('\n').pop() || `ffmpeg exited with ${code}`))
    })
  })
  return startUs
}
