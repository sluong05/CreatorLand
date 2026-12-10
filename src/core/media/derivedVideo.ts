/**
 * Derived video files: cached FFmpeg renders of a clip's source span that the
 * preview AND the export decode instead of the original (main/media/derivedVideo.ts
 * makes them through the media job queue).
 *
 *  - Video noise reduction (`VideoClip.noiseReduction`): hqdn3d / nlmeans.
 *  - Optical-flow smooth slow-mo (`VideoClip.slowMo = 'flow'`): FFmpeg
 *    minterpolate (motion-compensated interpolation) renders the span at the
 *    rate the timeline needs (project fps ÷ slowest speed), so every output
 *    frame is a real in-between picture instead of a blend of two frames.
 *
 *  - Deflicker (`VideoClip.deflicker`, VE-030): FFmpeg deflicker evens out
 *    each frame's brightness against a moving window of its neighbours
 *    (timelapses, LED / mains flicker).
 *
 * They can be on together (one file: deflicker, denoise, then interpolate). A file
 * keeps its own time axis starting at 0, which is source time `startUs`
 * (`VisualLayer.variant.offset`). Until the file exists the clip renders as
 * before: the original, and frame blending for 'flow'.
 *
 * The files are generated data: `MediaAsset.derived` lists the ready ones (no
 * undo step). A variant is used by any clip with the same settings whose
 * source span it covers, so trimming a clip shorter reuses its file.
 */
import { instantSpeed } from '../speed/speedCurve'
import type { Micros } from '../model/time'
import type { MediaAsset, Project, VideoClip } from '../model/types'

import type { DenoiseLevel, DerivedVideo } from '../model/types'
export type { DenoiseLevel, DerivedVideo }
export const DENOISE_LEVELS: readonly DenoiseLevel[] = ['low', 'medium', 'high']

/** What a derived file contains. */
export interface DerivedVideoSpec {
  /** Noise reduction strength, or absent. */
  denoise?: DenoiseLevel
  /** Output frame rate of the motion-interpolated render, or absent. */
  flowFps?: number
  /** Deflicker window level, or absent. */
  deflicker?: DenoiseLevel
}

/** What a clip needs: the spec and the source span to render. */
export interface DerivedRequest {
  spec: DerivedVideoSpec
  startUs: Micros
  endUs: Micros
}

/** Highest interpolated frame rate (0.1× on a 24 fps timeline needs 240). */
export const FLOW_MAX_FPS = 240

export function isDenoiseLevel(v: unknown): v is DenoiseLevel {
  return v === 'low' || v === 'medium' || v === 'high'
}

/** Slowest instantaneous speed of a clip (speed curves sampled). */
export function slowestSpeed(c: Pick<VideoClip, 'speed' | 'speedCurve' | 'duration'>): number {
  if (!c.speedCurve) return Math.abs(c.speed)
  let min = Infinity
  for (let i = 0; i <= 64; i++) min = Math.min(min, instantSpeed(c, (c.duration * i) / 64))
  return Math.abs(min)
}

/**
 * Frame rate the interpolated file needs for a clip, or null when the clip
 * never plays slower than its source (nothing to interpolate).
 */
export function flowFpsFor(clip: Pick<VideoClip, 'speed' | 'speedCurve' | 'duration'>, projectFps: number, mediaFps: number | undefined): number | null {
  const slow = slowestSpeed(clip)
  if (!(slow > 0) || slow >= 0.999) return null
  const src = mediaFps && mediaFps > 0 ? mediaFps : 30
  const fps = Math.min(FLOW_MAX_FPS, (projectFps > 0 ? projectFps : 30) / slow)
  if (fps <= src * 1.05) return null
  return Math.round(fps * 1000) / 1000
}

/** Source span [lo, hi] a clip reads (µs). */
function sourceSpan(clip: VideoClip, media: MediaAsset): [number, number] {
  const max = Math.max(0, media.duration - 1)
  if (clip.freezeFrame) return [Math.min(max, clip.sourceIn), Math.min(max, clip.sourceIn)]
  const span = Math.max(0, clip.duration * Math.abs(clip.speed))
  return [Math.max(0, Math.min(max, clip.sourceIn)), Math.max(0, Math.min(max, clip.sourceIn + span))]
}

/**
 * The derived file a clip needs, or null when it plays the original. The span
 * gets one source frame after its end (frame blending reads the next frame);
 * noise-reduction-only spans are widened to whole seconds so small trims reuse
 * the same file. An interpolated span starts exactly at the clip's first
 * source frame so the interpolated frames line up with the timeline's.
 */
export function derivedRequestFor(p: Project, clip: VideoClip): DerivedRequest | null {
  const media = p.media[clip.mediaId]
  if (!media || !media.hasVideo || media.kind !== 'video' || !(media.duration > 0)) return null
  const denoise = isDenoiseLevel(clip.noiseReduction) ? clip.noiseReduction : undefined
  const flowFps = clip.slowMo === 'flow' && !clip.freezeFrame ? flowFpsFor(clip, p.settings.fps, media.fps) : null
  // A frozen frame has no neighbours to even out against.
  const deflicker = isDenoiseLevel(clip.deflicker) && !clip.freezeFrame ? clip.deflicker : undefined
  if (!denoise && !flowFps && !deflicker) return null
  const frameDur = 1e6 / (media.fps && media.fps > 0 ? media.fps : 30)
  const [lo, hi] = sourceSpan(clip, media)
  let startUs = lo
  let endUs = Math.min(media.duration, hi + frameDur)
  if (!flowFps) {
    startUs = Math.floor(lo / 1e6) * 1e6
    endUs = Math.min(media.duration, Math.ceil((hi + frameDur) / 1e6) * 1e6)
  }
  return { spec: { ...(deflicker ? { deflicker } : {}), ...(denoise ? { denoise } : {}), ...(flowFps ? { flowFps } : {}) }, startUs: Math.round(startUs), endUs: Math.round(endUs) }
}

export function sameSpec(a: DerivedVideoSpec, b: DerivedVideoSpec): boolean {
  return (a.denoise ?? null) === (b.denoise ?? null) && (a.flowFps ?? null) === (b.flowFps ?? null) && (a.deflicker ?? null) === (b.deflicker ?? null)
}

/** A ready file on `media` with this spec covering [startUs, endUs], or null. */
export function findDerived(media: Pick<MediaAsset, 'derived'> | undefined, req: DerivedRequest): DerivedVideo | null {
  // A span that ends at the media's end is covered by a file that ends within a frame of it.
  for (const d of media?.derived ?? []) {
    if (!sameSpec(d, req.spec)) continue
    if (d.startUs <= req.startUs + 1 && d.endUs >= req.endUs - 1) return d
  }
  return null
}

/** Whether a clip asks for any derived render (noise reduction, optical flow, deflicker). */
function usesDerived(c: VideoClip): boolean {
  return !!c.noiseReduction || c.slowMo === 'flow' || !!c.deflicker
}

/** The ready derived file a clip plays from, or null (original / not ready yet). */
export function clipDerivedVideo(p: Project, clip: VideoClip): DerivedVideo | null {
  if (!usesDerived(clip)) return null
  const req = derivedRequestFor(p, clip)
  if (!req) return null
  return findDerived(p.media[clip.mediaId], req)
}

/** Stable short hash of a request (cache file names, job identity). */
export function derivedKey(req: DerivedRequest): string {
  // Deflicker is appended only when on, so the keys (file names) of older renders stay the same.
  const s = `${req.spec.denoise ?? '-'}|${req.spec.flowFps ?? '-'}|${req.startUs}|${req.endUs}` + (req.spec.deflicker ? `|df:${req.spec.deflicker}` : '')
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0
    h2 = Math.imul(h2 + c, 2246822519) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
}

/** Every derived file the project's clips need and don't have yet, once per (media, request). */
export function missingDerived(p: Project): { mediaId: string; req: DerivedRequest }[] {
  const out: { mediaId: string; req: DerivedRequest }[] = []
  const seen = new Set<string>()
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'video' || !usesDerived(c)) continue
    const m = p.media[c.mediaId]
    if (!m || m.missing) continue
    const req = derivedRequestFor(p, c)
    if (!req || findDerived(m, req)) continue
    const k = `${m.id}:${derivedKey(req)}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push({ mediaId: m.id, req })
  }
  return out
}

/** Keep a list of derived files short: drop duplicates of the same spec+span (newest wins). */
export function addDerived(list: readonly DerivedVideo[] | undefined, d: DerivedVideo): DerivedVideo[] {
  const rest = (list ?? []).filter((x) => !(sameSpec(x, d) && x.startUs === d.startUs && x.endUs === d.endUs))
  return [...rest, d].slice(-24)
}
