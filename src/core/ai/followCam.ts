/**
 * Follow-cam: a virtual camera operator that keeps one tracked player framed
 * when wide footage is shown on a narrower canvas (16:9 courtside video in a
 * 9:16 Reel/TikTok).
 *
 * Input is the clip's player track (TrackSample[] from the player tracker,
 * stored as the clip's normal motion track so text and stickers can follow
 * the player too). Output is `visual.transform.x/y` keyframes plus Fill and
 * an optional zoom, so preview and export render the same path through the
 * resolver, and the path stays editable like any other keyframes.
 *
 * The camera path is:
 *  1. robust: frames where the player was hidden are bridged, single-frame
 *     glitches are removed with a short median;
 *  2. smooth: zero-phase smoothing (no lag behind the player) whose strength
 *     is the "Smoothness" setting;
 *  3. safe: however calm the camera, the player is never allowed to leave
 *     the frame; the path is pulled back towards them when they would.
 */
import type { Keyframe, Project, TrackSample, VideoClip, FollowCam } from '../model/types'
import { fillLayerSize, pathToPlan, smoothPath, type ReframePlan, type SubjectSample } from './reframe'

export const DEFAULT_FOLLOW_CAM: FollowCam = { smoothing: 0.6, zoom: 1 }

export const FOLLOW_ZOOM_MIN = 1
export const FOLLOW_ZOOM_MAX = 2.5

/** Below this confidence a track sample is treated as "player hidden". */
const MIN_CONFIDENCE = 0.35

/** Median of x/y over confident samples within ±halfWindow seconds (kills one-frame jumps). */
function medianFilter(samples: readonly SubjectSample[], halfWindow: number): SubjectSample[] {
  const conf = samples.filter((s) => s.weight > 0)
  const out: SubjectSample[] = []
  let lo = 0
  let hi = 0
  for (const s of samples) {
    if (s.weight <= 0) {
      out.push(s)
      continue
    }
    while (lo < conf.length && conf[lo].t < s.t - halfWindow) lo++
    while (hi < conf.length && conf[hi].t <= s.t + halfWindow) hi++
    const win = conf.slice(lo, hi)
    const med = (vals: number[]) => {
      vals.sort((a, b) => a - b)
      return vals[vals.length >> 1]
    }
    out.push({ ...s, x: med(win.map((w) => w.x)), y: med(win.map((w) => w.y)) })
  }
  return out
}

/** Positions with hidden stretches bridged: hold the last seen position (the first one before it). */
function holdGaps(samples: readonly SubjectSample[]): { t: number; x: number; y: number }[] {
  const first = samples.find((s) => s.weight > 0)
  if (!first) return samples.map((s) => ({ t: s.t, x: 0.5, y: 0.5 }))
  let last = first
  return samples.map((s) => {
    if (s.weight > 0) last = s
    return { t: s.t, x: last.x, y: last.y }
  })
}

/**
 * Zero-phase smoothing without the end effect: the forward/backward filter
 * lags a moving player near the first and last frames, so the path is
 * extended past both ends by point reflection (continuing the motion)
 * before smoothing.
 */
function smoothNoEndLag(pts: readonly { t: number; x: number; y: number }[], smoothing: number): { t: number; x: number; y: number }[] {
  if (pts.length < 3) return pts.map((p) => ({ ...p }))
  const pad = 3 * (0.15 + smoothing * 1.2)
  const a = pts[0]
  const b = pts[pts.length - 1]
  const head = pts.filter((p) => p.t > a.t && p.t - a.t <= pad).map((p) => ({ t: 2 * a.t - p.t, x: 2 * a.x - p.x, y: 2 * a.y - p.y })).reverse()
  const tail = pts.filter((p) => p.t < b.t && b.t - p.t <= pad).map((p) => ({ t: 2 * b.t - p.t, x: 2 * b.x - p.x, y: 2 * b.y - p.y })).reverse()
  const all = [...head, ...pts, ...tail].map((p) => ({ ...p, weight: 1 }))
  return smoothPath(all, smoothing).slice(head.length, head.length + pts.length)
}

/**
 * Where the camera looks over time, in SOURCE seconds and source fractions.
 * `visW/visH` are the visible window's size as fractions of the source (so
 * the player can be kept inside it).
 */
export function followPath(
  track: readonly TrackSample[],
  smoothing: number,
  visW: number,
  visH: number
): { t: number; x: number; y: number }[] {
  const sorted = [...track].sort((a, b) => a.t - b.t)
  if (!sorted.length) return []
  const raw: SubjectSample[] = sorted.map((s) => ({
    t: s.t / 1e6,
    x: s.x,
    y: s.y,
    weight: s.confidence >= MIN_CONFIDENCE ? s.confidence : 0
  }))
  const clean = medianFilter(raw, 0.1)
  // Where the player really is (hidden stretches: held), which the camera must keep in view.
  const target = holdGaps(clean)
  let path = smoothNoEndLag(target, Math.min(1, Math.max(0, smoothing)))
  // How far the camera may drift from the player: their whole body stays
  // inside the visible window, with a little margin.
  const mx = Math.max(0, 0.9 * (visW * 0.5 - Math.min(visW * 0.2, 0.5 * (sorted[0].w || 0.05))))
  const my = Math.max(0, 0.9 * (visH * 0.5 - Math.min(visH * 0.25, 0.5 * (sorted[0].h || 0.1))))
  let pulled = false
  path = path.map((p, i) => {
    const tx = target[i].x
    const ty = target[i].y
    const x = Math.min(tx + mx * 0.75, Math.max(tx - mx * 0.75, p.x))
    const y = Math.min(ty + my * 0.75, Math.max(ty - my * 0.75, p.y))
    if (x !== p.x || y !== p.y) pulled = true
    return { t: p.t, x, y }
  })
  // Clamping can leave corners; one light pass rounds them off, then a hard
  // limit makes sure that pass didn't push the player out of the frame.
  if (pulled) path = smoothNoEndLag(path, 0)
  return path.map((p, i) => ({
    t: p.t,
    x: Math.min(target[i].x + mx, Math.max(target[i].x - mx, p.x)),
    y: Math.min(target[i].y + my, Math.max(target[i].y - my, p.y))
  }))
}

/** Below this confidence a ball sample means "ball not seen". */
const BALL_MIN_CONFIDENCE = 0.2

/**
 * Where the camera looks when following the BALL (source seconds, source
 * fractions). The ball must stay in the visible window whenever it is seen;
 * within that, the camera leans towards the player (when a player track is
 * given and both fit), and while the ball isn't seen (before the serve,
 * between points, hidden behind someone) it frames the player instead, or
 * holds.
 *
 * `ball` and `player` are sorted-or-not track samples in source µs.
 */
export function followBallPath(
  ball: readonly TrackSample[],
  player: readonly TrackSample[] | null,
  smoothing: number,
  visW: number,
  visH: number
): { t: number; x: number; y: number }[] {
  const sorted = [...ball].sort((a, b) => a.t - b.t)
  if (!sorted.length) return []
  const pl = player?.length ? [...player].sort((a, b) => a.t - b.t) : null
  const playerAt = (t: number): { x: number; y: number; w: number; h: number } | null => {
    if (!pl) return null
    // Nearest sample (tracks share the clip's time base; spacing is a frame or two).
    let lo = 0
    let hi = pl.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (pl[mid].t < t) lo = mid + 1
      else hi = mid
    }
    const s = lo > 0 && Math.abs(pl[lo - 1].t - t) < Math.abs(pl[lo].t - t) ? pl[lo - 1] : pl[lo]
    return s.confidence >= MIN_CONFIDENCE ? s : null
  }
  // Keep the ball this far inside the window edge (fraction of the source).
  const ballMx = Math.max(0, visW * 0.5 - Math.min(visW * 0.18, 0.03))
  const ballMy = Math.max(0, visH * 0.5 - Math.min(visH * 0.18, 0.03))
  let lastPlayer: { x: number; y: number; w: number; h: number } | null = null
  // Per frame: the wanted centre and the range the camera centre must stay in.
  const rows = sorted.map((s) => {
    const seen = s.confidence >= BALL_MIN_CONFIDENCE
    const p = playerAt(s.t) ?? lastPlayer
    if (p) lastPlayer = p
    const axis = (bv: number, pv: number | null, psz: number, vis: number, bm: number) => {
      if (!seen) {
        // No ball: frame the player if we have one, else hold (filled below).
        return pv == null ? { want: NaN, lo: -Infinity, hi: Infinity } : { want: pv, lo: -Infinity, hi: Infinity }
      }
      const lo = bv - bm
      const hi = bv + bm
      if (pv == null) return { want: bv, lo, hi }
      // Player range: their body inside the window.
      const pm = Math.max(0, vis * 0.5 - Math.min(vis * 0.25, psz * 0.6))
      const plo = Math.max(lo, pv - pm)
      const phi = Math.min(hi, pv + pm)
      // Both fit: aim between them (ball weighted), inside the shared range.
      if (plo <= phi) return { want: Math.min(phi, Math.max(plo, 0.65 * bv + 0.35 * pv)), lo, hi }
      return { want: bv, lo, hi }
    }
    const ax = axis(s.x, p ? p.x : null, p?.w ?? 0.03, visW, ballMx)
    const ay = axis(s.y, p ? p.y : null, p?.h ?? 0.1, visH, ballMy)
    return { t: s.t / 1e6, ax, ay }
  })
  // Hold through stretches with nothing to aim at (and before the first).
  const firstX = rows.find((r) => !Number.isNaN(r.ax.want))
  const firstY = rows.find((r) => !Number.isNaN(r.ay.want))
  let hx = firstX ? firstX.ax.want : 0.5
  let hy = firstY ? firstY.ay.want : 0.5
  const target = rows.map((r) => {
    if (!Number.isNaN(r.ax.want)) hx = r.ax.want
    if (!Number.isNaN(r.ay.want)) hy = r.ay.want
    return { t: r.t, x: hx, y: hy }
  })
  const sm = Math.min(1, Math.max(0, smoothing))
  // A ball moves much faster than a player: the same "smoothness" setting
  // means a quicker camera here, or it would spend its time pinned to the
  // edge of the frame chasing the ball.
  let path = smoothNoEndLag(target, sm * 0.6)
  const clampTo = (pts: { t: number; x: number; y: number }[]) =>
    pts.map((p, i) => ({
      t: p.t,
      x: Math.min(rows[i].ax.hi, Math.max(rows[i].ax.lo, p.x)),
      y: Math.min(rows[i].ay.hi, Math.max(rows[i].ay.lo, p.y))
    }))
  // The ball stays in view: clamp, round the corners off, clamp again.
  path = clampTo(path)
  path = clampTo(smoothNoEndLag(path, 0))
  return path
}

/** Camera keyframes for a clip that follows the ball (and leans towards the player when there is a player track). */
export function planFollowBall(
  clip: Pick<VideoClip, 'start' | 'duration' | 'sourceIn' | 'speed' | 'reverse'>,
  ball: readonly TrackSample[],
  player: readonly TrackSample[] | null,
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  settings: FollowCam
): ReframePlan {
  const zoom = clampZoom(settings.zoom)
  const { lw, lh } = fillLayerSize(srcW, srcH, canvasW, canvasH, zoom)
  const visW = Math.min(1, 1 / lw)
  const visH = Math.min(1, 1 / lh)
  const path = followBallPath(ball, player, settings.smoothing, visW, visH)
  return pathToPlan(clip, path, lw, lh, 0.0025)
}

/** Camera keyframes for a clip from its player track. */
export function planFollowCam(
  clip: Pick<VideoClip, 'start' | 'duration' | 'sourceIn' | 'speed' | 'reverse'>,
  track: readonly TrackSample[],
  srcW: number,
  srcH: number,
  canvasW: number,
  canvasH: number,
  settings: FollowCam
): ReframePlan {
  const zoom = clampZoom(settings.zoom)
  const { lw, lh } = fillLayerSize(srcW, srcH, canvasW, canvasH, zoom)
  // The visible part of the source, as fractions of it.
  const visW = Math.min(1, 1 / lw)
  const visH = Math.min(1, 1 / lh)
  const path = followPath(track, settings.smoothing, visW, visH)
  return pathToPlan(clip, path, lw, lh, 0.0025)
}

export function clampZoom(z: number): number {
  return Math.min(FOLLOW_ZOOM_MAX, Math.max(FOLLOW_ZOOM_MIN, Number.isFinite(z) ? z : 1))
}

/** Write a follow-cam plan onto a clip (Fill, zoom, x/y keyframes) and remember its settings. */
export function applyFollowCam(p: Project, clipId: string, plan: ReframePlan, settings: FollowCam): void {
  const clip = p.clips[clipId]
  if (!clip || clip.type !== 'video') throw new Error('Select a video clip to follow a player')
  const zoom = clampZoom(settings.zoom)
  clip.visual.fit = 'fill'
  clip.visual.transform.scaleX = zoom
  clip.visual.transform.scaleY = zoom
  clip.visual.transform.rotation = 0
  delete clip.keyframes['visual.transform.scaleX']
  delete clip.keyframes['visual.transform.scaleY']
  delete clip.keyframes['visual.transform.rotation']
  for (const [axis, keys] of [['x', plan.x], ['y', plan.y]] as const) {
    const path = `visual.transform.${axis}`
    if (keys.length) {
      clip.keyframes[path] = keys as Keyframe[]
      clip.visual.transform[axis] = keys[0].value
    } else {
      delete clip.keyframes[path]
      clip.visual.transform[axis] = 0.5
    }
  }
  clip.followCam = { smoothing: Math.min(1, Math.max(0, settings.smoothing)), zoom, ...(settings.subject && settings.subject !== 'player' ? { subject: settings.subject } : {}) }
}

/** Displayed (rotation-applied) size of a clip's media, or null when unknown. */
export function displayedSize(p: Project, clip: VideoClip): { w: number; h: number } | null {
  const m = p.media[clip.mediaId]
  if (!m?.width || !m.height) return null
  const rot = m.rotation === 90 || m.rotation === 270
  return { w: rot ? m.height : m.width, h: rot ? m.width : m.height }
}

/** Regenerate a clip's follow-cam keyframes from its track (after a settings or canvas change). */
export function refreshFollowCam(p: Project, clipId: string, settings?: Partial<FollowCam>): void {
  const clip = p.clips[clipId]
  if (!clip || clip.type !== 'video') throw new Error('Select a video clip to follow a player')
  const next: FollowCam = { ...DEFAULT_FOLLOW_CAM, ...(clip.followCam ?? {}), ...settings }
  const size = displayedSize(p, clip)
  if (next.subject === 'ball' || next.subject === 'ball-player') {
    if (!clip.ballTrack?.samples.length) throw new Error('This clip has no tracked ball yet')
    if (!size) throw new Error('The clip’s video size is unknown')
    const player = next.subject === 'ball-player' && clip.tracking?.samples.length ? clip.tracking.samples : null
    const plan = planFollowBall(clip, clip.ballTrack.samples, player, size.w, size.h, p.settings.width, p.settings.height, next)
    applyFollowCam(p, clipId, plan, next)
    return
  }
  if (!clip.tracking?.samples.length) throw new Error('This clip has no tracked player yet')
  if (!size) throw new Error('The clip’s video size is unknown')
  const plan = planFollowCam(clip, clip.tracking.samples, size.w, size.h, p.settings.width, p.settings.height, next)
  applyFollowCam(p, clipId, plan, next)
}

/** Share of a ball track where the ball was seen (0..1). */
export function ballSeenShare(track: readonly TrackSample[]): number {
  if (!track.length) return 0
  return track.filter((s) => s.confidence >= BALL_MIN_CONFIDENCE).length / track.length
}

/** Remove the follow-cam: back to a centred, fitted clip (the track is kept). */
export function removeFollowCam(p: Project, clipId: string): void {
  const clip = p.clips[clipId]
  if (!clip || clip.type !== 'video') return
  delete clip.keyframes['visual.transform.x']
  delete clip.keyframes['visual.transform.y']
  clip.visual.transform.x = 0.5
  clip.visual.transform.y = 0.5
  clip.visual.transform.scaleX = 1
  clip.visual.transform.scaleY = 1
  clip.followCam = null
}

/**
 * Replace the track from `fromT` (source µs) on with a re-picked one (the
 * user clicked the player again part-way through), keeping what came before.
 */
export function mergeTrackFrom(old: readonly TrackSample[], fresh: readonly TrackSample[], fromT: number): TrackSample[] {
  return [...old.filter((s) => s.t < fromT), ...fresh.filter((s) => s.t >= fromT)].sort((a, b) => a.t - b.t)
}
