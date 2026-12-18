/**
 * Decides how to keep one <video> element in step with the timeline clock.
 *
 * Pure so it can be unit-tested; the renderer's VideoPool applies the returned
 * action to the element every animation frame. Times are in SECONDS (the unit
 * HTMLMediaElement uses).
 *
 * Strategy:
 *  - paused, reversed or frozen clips: show the exact frame by seeking (no play()).
 *  - forward playback: let the decoder play at `speed`; correct small drift by
 *    nudging playbackRate (inaudible: video elements are muted, audio comes from
 *    the Web Audio engine), and hard-seek when drift is large (after edits,
 *    stalls or a jump of the playhead).
 */
import type { ResolvedFrame } from '../composition/resolve'
import { flattenLayers, layerClip, sourceTimeAt, videoSourceTimeAt, visibleStart } from '../composition/resolve'
import { clipDerivedVideo } from '../media/derivedVideo'
import { isVisualTrackKind } from '../model/queries'
import { instantSpeed } from '../speed/speedCurve'
import type { Micros } from '../model/time'
import type { Project } from '../model/types'

export interface VideoSyncInput {
  /** Timeline is playing. */
  playing: boolean
  /** Source time the frame on screen should show now (s). */
  desired: number
  /** element.currentTime (s). */
  current: number
  /** element.paused */
  paused: boolean
  /** A seek has been issued and not finished yet. */
  seeking: boolean
  /** Target of the in-flight seek, if any (s). */
  seekTarget: number | null
  /** Clip playback rate (> 0). */
  speed: number
  /** False for reversed or freeze-frame clips: the element must be driven by seeks. */
  canPlay: boolean
  /** Duration of one source frame (s); 1/30 if unknown. */
  frameDur: number
  /**
   * How long the in-flight seek has been running (ms). When given, exact-frame
   * mode lets a running seek land instead of replacing it (see
   * `MAX_SEEK_WAIT_MS`); without it every new target re-seeks at once.
   */
  seekAgeMs?: number
}

export type VideoSyncAction =
  | { kind: 'none' }
  | { kind: 'seek'; to: number; pause: boolean }
  | { kind: 'play'; from: number; rate: number }
  | { kind: 'rate'; rate: number }

/** Drift beyond this (s) is fixed with a seek instead of a rate nudge. */
export const HARD_SYNC_THRESHOLD = 0.25
/** Drift below this (s) is ignored while playing. */
export const SOFT_SYNC_DEADBAND = 0.012
/** Max relative rate correction. */
export const MAX_RATE_NUDGE = 0.2
/**
 * Seek slightly past the requested time so the decoder lands on the frame
 * that *contains* t, even when container timestamps are rounded (e.g. WebM ms).
 */
export const SEEK_EPSILON = 0.001

/**
 * Scrubbing: a new seek aborts the one in flight, and on long-GOP footage (4K /
 * HDR phone video, a keyframe about every second) a seek takes longer than a
 * display frame, so re-seeking on every playhead move meant no seek ever landed
 * and the player froze until the drag stopped. Instead a running seek is left to
 * land (the newest target follows right after), unless it has been running
 * longer than this (a stuck decoder shouldn't hold the player).
 */
export const MAX_SEEK_WAIT_MS = 1000

export function seekTargetFor(desired: number): number {
  return Math.max(0, desired + SEEK_EPSILON)
}

/** Faster clips (up to 100×) are shown by seeking: a decoder can't play that fast. */
export const MAX_PLAY_RATE = 16

/** Chromium supports playbackRate in [1/16, 16]. */
export function clampRate(r: number): number {
  return Math.min(16, Math.max(0.0625, r))
}

export function decideVideoSync(i: VideoSyncInput): VideoSyncAction {
  const target = seekTargetFor(i.desired)
  if (!i.playing || !i.canPlay) {
    // Exact-frame mode. While a seek is in flight, wait for it unless the
    // target moved to a different frame (scrubbing); then re-seek.
    const ref = i.seeking && i.seekTarget != null ? i.seekTarget : i.current
    const sameFrame = Math.abs(ref - target) < i.frameDur / 2
    if (sameFrame && i.paused) return { kind: 'none' }
    // Let the running seek land first; the newest target is sought right after it.
    if (i.seeking && i.paused && i.seekAgeMs != null && i.seekAgeMs < MAX_SEEK_WAIT_MS) return { kind: 'none' }
    return { kind: 'seek', to: target, pause: true }
  }
  if (i.seeking) return { kind: 'none' }
  const drift = i.current - i.desired
  if (i.paused) return { kind: 'play', from: target, rate: clampRate(i.speed) }
  if (Math.abs(drift) > HARD_SYNC_THRESHOLD) return { kind: 'seek', to: target, pause: false }
  if (Math.abs(drift) < SOFT_SYNC_DEADBAND) return { kind: 'rate', rate: clampRate(i.speed) }
  // Ahead -> slow down, behind -> speed up; proportional, capped.
  const nudge = Math.max(-MAX_RATE_NUDGE, Math.min(MAX_RATE_NUDGE, -drift * 2.5))
  return { kind: 'rate', rate: clampRate(i.speed * (1 + nudge)) }
}

// ---------------------------------------------------------------------------
// Which video clips need a decoder right now
// ---------------------------------------------------------------------------

export interface VideoRequest {
  clipId: string
  mediaId: string
  /** Source time to show (µs). */
  sourceTime: Micros
  speed: number
  /** False when the element must be driven by seeks (reverse, freeze frame). */
  canPlay: boolean
  /** True for clips that start soon and are only being pre-rolled. */
  upcoming: boolean
  /** Derived file to decode instead of the media (`VisualLayer.variant`); `sourceTime` is in its time. */
  variant?: { path: string; offset: Micros; fps?: number }
}

/**
 * Video layers visible in `frame`, plus clips starting within `lookahead` µs
 * after `t` (pre-rolled to their first frame so cuts are seamless).
 */
export function videoRequests(project: Project, frame: ResolvedFrame, t: Micros, lookahead: Micros = 0): VideoRequest[] {
  const out: VideoRequest[] = []
  const seen = new Set<string>()
  // Layers inside compound clips too (their ids are unique per compound instance).
  for (const l of flattenLayers(frame)) {
    if (l.type !== 'video' || !l.mediaId || l.sourceTime == null) continue
    const c = layerClip(project, l)
    if (!c || c.type !== 'video') continue
    seen.add(l.clipId)
    // Ramped clips and clips easing through a transition: the decoder follows the
    // instantaneous rate; drift correction absorbs the rest.
    const local = Math.round(l.time * 1e6)
    const speed = instantSpeed(c, local) * l.timeRate
    out.push({ clipId: l.clipId, mediaId: c.mediaId, sourceTime: l.sourceTime, speed, canPlay: !c.reverse && !c.freezeFrame && speed <= MAX_PLAY_RATE, upcoming: false, ...(l.variant ? { variant: l.variant } : {}) })
  }
  if (lookahead > 0) {
    const visible = new Set(project.tracks.filter((tr) => isVisualTrackKind(tr.kind) && !tr.hidden).map((tr) => tr.id))
    for (const c of Object.values(project.clips)) {
      if (c.type !== 'video' || seen.has(c.id) || !c.enabled || !visible.has(c.trackId)) continue
      // A transition into the clip shows it before its start.
      const shown = visibleStart(project, c)
      if (shown > t && shown <= t + lookahead) {
        const dv = clipDerivedVideo(project, c)
        // Where the picture starts: before the clip's source in point when a transition plays into its handle (TR-014).
        const st0 = shown < c.start ? videoSourceTimeAt(project, c, shown) : sourceTimeAt(c, c.start, project.media[c.mediaId])
        out.push({
          clipId: c.id,
          mediaId: c.mediaId,
          ...(dv ? { variant: { path: dv.path, offset: dv.startUs, ...(dv.flowFps ? { fps: dv.flowFps } : {}) } } : {}),
          sourceTime: dv ? Math.max(0, Math.min(dv.endUs - dv.startUs - 1, st0 - dv.startUs)) : st0,
          speed: instantSpeed(c, 0),
          canPlay: !c.reverse && !c.freezeFrame && instantSpeed(c, 0) <= MAX_PLAY_RATE,
          upcoming: true
        })
      }
    }
  }
  return out
}
