/**
 * Attaching clips to a motion track.
 *
 * A tracked video clip stores samples in SOURCE time and SOURCE-frame
 * coordinates. To make text/stickers/overlays follow it, we sample the
 * tracked clip on every timeline frame where the follower is visible, map
 * the tracked point through the clip's resolved layer box (fit, crop,
 * transform, rotation, flips, speed/ramps/reverse) into canvas space, and
 * write ordinary position keyframes. Preview and export just evaluate those
 * keyframes, so they always agree; re-tracking regenerates them.
 */
import { evaluateProperty } from '../model/keyframes'
import { clamp, type Micros } from '../model/time'
import type { Clip, Id, Keyframe, Project, TrackingData, TrackingLink, TrackSample, VideoClip, VisualClip } from '../model/types'
import { resolveFrame, sourceTimeAt, type VisualLayer } from '../composition/resolve'
import { createId } from '../model/ids'

export const TRACKED_PATHS = ['visual.transform.x', 'visual.transform.y'] as const
export const TRACKED_SCALE_PATHS = ['visual.transform.scaleX', 'visual.transform.scaleY'] as const
/** Mask-following links (adjustment layers / blur regions) write these instead. */
export const TRACKED_MASK_PATHS = ['visual.mask.centerX', 'visual.mask.centerY'] as const
export const TRACKED_MASK_SIZE_PATHS = ['visual.mask.width', 'visual.mask.height'] as const
/** Rotation path written when a link follows rotation (KF-020). */
export function trackedRotationPath(link: Pick<TrackingLink, 'target'> | null | undefined): string {
  return link?.target === 'mask' ? 'visual.mask.rotation' : 'visual.transform.rotation'
}

/** Adjustment layers cover the canvas, so their mask (not their box) follows a track. */
export function trackingTargetFor(c: Clip): 'transform' | 'mask' {
  return c.type === 'adjustment' ? 'mask' : 'transform'
}

/** [x, y, scaleX, scaleY] paths a link writes. */
function linkPaths(link: TrackingLink | null | undefined): readonly [string, string, string, string] {
  return link?.target === 'mask'
    ? [...TRACKED_MASK_PATHS, ...TRACKED_MASK_SIZE_PATHS]
    : [...TRACKED_PATHS, ...TRACKED_SCALE_PATHS]
}

/** Every path a link writes (position, size, and rotation when it follows rotation). */
function allLinkPaths(link: TrackingLink | null | undefined): string[] {
  return link?.followRotation ? [...linkPaths(link), trackedRotationPath(link)] : [...linkPaths(link)]
}

/** Interpolated tracking sample at a source time (clamped to the analysed range). */
export function sampleAt(data: TrackingData, t: Micros): TrackSample | null {
  const s = data.samples
  if (s.length === 0) return null
  if (t <= s[0].t) return s[0]
  if (t >= s[s.length - 1].t) return s[s.length - 1]
  let lo = 0
  let hi = s.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (s[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = s[lo]
  const b = s[hi]
  const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0
  const L = (x: number, y: number) => x + (y - x) * k
  return { t, x: L(a.x, b.x), y: L(a.y, b.y), w: L(a.w, b.w), h: L(a.h, b.h), confidence: Math.min(a.confidence, b.confidence), rot: L(a.rot ?? 0, b.rot ?? 0) }
}

/** Map a point given as fractions of the source frame to canvas fractions, using a resolved layer. */
export function sourcePointToCanvas(layer: VisualLayer, px: number, py: number, canvasW: number, canvasH: number): { x: number; y: number } {
  const c = layer.crop
  const u = (px - c.left) / Math.max(1e-6, 1 - c.left - c.right)
  const v = (py - c.top) / Math.max(1e-6, 1 - c.top - c.bottom)
  let lx = (u - 0.5) * layer.box.width
  let ly = (v - 0.5) * layer.box.height
  if (layer.box.flipH) lx = -lx
  if (layer.box.flipV) ly = -ly
  const r = (layer.box.rotation * Math.PI) / 180
  const x = layer.box.cx + lx * Math.cos(r) - ly * Math.sin(r)
  const y = layer.box.cy + lx * Math.sin(r) + ly * Math.cos(r)
  return { x: x / canvasW, y: y / canvasH }
}

/**
 * Canvas fractions → the layer's own mask space (0..1 of its box, before
 * rotation and flips), the inverse of the box transform. Used when a clip's
 * mask (not its position) follows a track (MK-019).
 */
export function canvasToLayerUnit(layer: VisualLayer, x: number, y: number, canvasW: number, canvasH: number): { x: number; y: number } {
  const dx = x * canvasW - layer.box.cx
  const dy = y * canvasH - layer.box.cy
  const r = (-layer.box.rotation * Math.PI) / 180
  let lx = dx * Math.cos(r) - dy * Math.sin(r)
  let ly = dx * Math.sin(r) + dy * Math.cos(r)
  if (layer.box.flipH) lx = -lx
  if (layer.box.flipV) ly = -ly
  return { x: lx / (layer.box.width || 1) + 0.5, y: ly / (layer.box.height || 1) + 0.5 }
}

/** A mask link on a layer whose mask lives in its own box (not an adjustment layer covering the canvas). */
function maskInLayerSpace(f: Clip, link: Pick<TrackingLink, 'target'> | null | undefined): boolean {
  return link?.target === 'mask' && f.type !== 'adjustment'
}

/** Tracked point in the follower's coordinates: canvas fractions, or its mask space for layer masks. */
function followerPoint(p: Project, f: VisualClip, link: Pick<TrackingLink, 'target'>, pt: TrackPoint): TrackPoint | null {
  if (!maskInLayerSpace(f, link)) return pt
  const L = layerFor(p, f.id, pt.t)
  if (!L || !L.box.width || !L.box.height) return null
  const u = canvasToLayerUnit(L, pt.x, pt.y, p.settings.width, p.settings.height)
  // In the layer's own space the box rotation is undone too.
  return { ...pt, x: u.x, y: u.y, size: pt.size / Math.hypot(L.box.width, L.box.height), rot: pt.rot - L.box.rotation }
}

/** Scale of the layer box relative to the source frame (px of canvas per source fraction), for size following. */
function layerFor(p: Project, clipId: Id, t: Micros): VisualLayer | undefined {
  return resolveFrame(p, t).layers.find((l) => l.clipId === clipId)
}

export interface TrackPoint {
  /** Timeline time. */
  t: Micros
  /** Canvas fractions. */
  x: number
  y: number
  /** Tracked region width relative to the frame (for size following). */
  size: number
  confidence: number
  /** Tracked region rotation on the canvas, degrees clockwise (KF-020). */
  rot: number
}

/** The tracked point on the canvas at timeline time t, or null outside the tracked clip / data. */
export function trackedPointAt(p: Project, source: VideoClip, t: Micros): TrackPoint | null {
  if (!source.tracking || t < source.start || t >= source.start + source.duration) return null
  const st = sourceTimeAt(source, t, p.media[source.mediaId])
  const s = sampleAt(source.tracking, st)
  const layer = layerFor(p, source.id, t)
  if (!s || !layer) return null
  const pt = sourcePointToCanvas(layer, s.x, s.y, p.settings.width, p.settings.height)
  // A mirrored layer turns the other way.
  const mirrored = !!layer.box.flipH !== !!layer.box.flipV
  const rot = layer.box.rotation + (mirrored ? -1 : 1) * (s.rot ?? 0)
  return { t, x: pt.x, y: pt.y, size: Math.hypot(s.w * layer.box.width, s.h * layer.box.height), confidence: s.confidence, rot }
}

/** Ramer–Douglas–Peucker on time-parameterised points (error = distance to the linear interpolation at the same time). */
export function simplifyTrack<T extends { t: number; x: number; y: number }>(pts: readonly T[], tolerance: number): T[] {
  if (pts.length <= 2) return pts.slice()
  const keep = new Uint8Array(pts.length)
  keep[0] = 1
  keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let worst = -1
    let idx = -1
    const A = pts[a]
    const B = pts[b]
    for (let i = a + 1; i < b; i++) {
      const k = B.t > A.t ? (pts[i].t - A.t) / (B.t - A.t) : 0
      const ex = A.x + (B.x - A.x) * k - pts[i].x
      const ey = A.y + (B.y - A.y) * k - pts[i].y
      const e = Math.hypot(ex, ey)
      if (e > worst) {
        worst = e
        idx = i
      }
    }
    if (worst > tolerance && idx > 0) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

function requireVisual(p: Project, id: Id): VisualClip {
  const c = p.clips[id]
  if (!c || c.type === 'audio') throw new Error('Pick a text, sticker, image or video clip to attach')
  return c
}

function requireTracked(p: Project, id: Id): VideoClip {
  const c = p.clips[id]
  if (!c || c.type !== 'video' || !c.tracking || c.tracking.samples.length === 0) throw new Error('That clip has no motion track yet')
  return c
}

/** Timeline frames where both clips are present. */
function overlap(a: Clip, b: Clip): [Micros, Micros] | null {
  const s = Math.max(a.start, b.start)
  const e = Math.min(a.start + a.duration, b.start + b.duration)
  return e > s ? [s, e] : null
}

/**
 * Generate the follower's keyframes from the link stored on it. Called by
 * attach and again whenever the tracked clip is re-tracked or edited.
 */
export function regenerateTrackingKeyframes(p: Project, followerId: Id, tolerance = 0.0012): number {
  const f = requireVisual(p, followerId)
  const link = f.trackingLink
  if (!link) return 0
  const src = requireTracked(p, link.sourceClipId)
  const span = overlap(f, src)
  const [px, py, psx, psy] = linkPaths(link)
  for (const path of allLinkPaths(link)) delete f.keyframes[path]
  if (!span) return 0
  const fps = p.settings.fps || 30
  const frame = 1e6 / fps
  const pts: TrackPoint[] = []
  const at = (t: Micros) => {
    const pt = trackedPointAt(p, src, t)
    return pt ? followerPoint(p, f, link, pt) : null
  }
  for (let t = span[0]; t < span[1]; t += frame) {
    const pt = at(Math.round(t))
    if (pt) pts.push(pt)
  }
  const last = at(span[1] - 1)
  if (last) pts.push(last)
  if (pts.length === 0) return 0
  // Light centred smoothing removes sub-pixel tracker jitter (exact for straight-line motion).
  const smooth = pts.map((q, i) => {
    if (i < 2 || i >= pts.length - 2) return q
    const w = [1, 2, 3, 2, 1]
    let x = 0
    let y = 0
    let r = 0
    for (let k = -2; k <= 2; k++) {
      x += pts[i + k].x * w[k + 2]
      y += pts[i + k].y * w[k + 2]
      r += pts[i + k].rot * w[k + 2]
    }
    return { ...q, x: x / 9, y: y / 9, rot: r / 9 }
  })
  const mk = (t: Micros, value: number): Keyframe => ({ id: createId('kf'), time: clamp(t - f.start, 0, f.duration), value, easing: 'linear' })
  const turn = !!link.followRotation
  const W = p.settings.width
  const H = p.settings.height
  // The pinned offset turns (and, following size, scales) with the target; in a layer's mask space it stays as is.
  const rotOffset = turn && !maskInLayerSpace(f, link)
  const placed = smooth.map((q) => {
    if (!rotOffset) return { ...q, x: q.x + link.offsetX, y: q.y + link.offsetY }
    const a = ((q.rot - (link.refRotation ?? 0)) * Math.PI) / 180
    const k = link.followScale && link.refSize ? q.size / link.refSize : 1
    const ox = link.offsetX * W
    const oy = link.offsetY * H
    return { ...q, x: q.x + (k * (ox * Math.cos(a) - oy * Math.sin(a))) / W, y: q.y + (k * (ox * Math.sin(a) + oy * Math.cos(a))) / H }
  })
  const simple = simplifyTrack(placed, tolerance)
  f.keyframes[px] = simple.map((q) => mk(q.t, q.x))
  f.keyframes[py] = simple.map((q) => mk(q.t, q.y))
  if (turn) {
    const rots = simplifyTrack(
      smooth.map((q) => ({ ...q, x: q.rot / 360, y: 0 })),
      0.3 / 360
    )
    f.keyframes[trackedRotationPath(link)] = rots.map((q) => mk(q.t, (link.baseRotation ?? 0) + q.rot - (link.refRotation ?? 0)))
  }
  if (link.followScale && link.refSize && link.refSize > 0) {
    const sizes = simplifyTrack(
      smooth.map((q) => ({ ...q, x: q.size / link.refSize!, y: 0 })),
      0.004
    )
    f.keyframes[psx] = sizes.map((q) => mk(q.t, (link.baseScaleX ?? 1) * q.x))
    f.keyframes[psy] = sizes.map((q) => mk(q.t, (link.baseScaleY ?? 1) * q.x))
  }
  return simple.length
}

/**
 * Make clip `followerId` follow the motion track of video clip `sourceId`.
 * The follower keeps its current offset from the tracked point at time `at`
 * (defaults to the start of the overlap), like pinning it in place.
 */
export function attachToTrack(p: Project, followerId: Id, sourceId: Id, opts: { at?: Micros; followScale?: boolean; followRotation?: boolean; target?: 'transform' | 'mask' } = {}): void {
  // A clip's own mask may follow its own track (MK-019: a circle mask on a tracked ball); its position may not.
  const target = opts.target ?? trackingTargetFor(p.clips[followerId] ?? ({ type: 'video' } as Clip))
  if (followerId === sourceId && target !== 'mask') throw new Error('A clip cannot follow its own track')
  const f = requireVisual(p, followerId)
  const src = requireTracked(p, sourceId)
  const span = overlap(f, src)
  if (!span) throw new Error('The clip must overlap the tracked clip in time')
  const at = opts.at != null && opts.at >= span[0] && opts.at < span[1] ? opts.at : span[0]
  // Detach first so we read the follower's own (untracked) position.
  if (f.trackingLink) detachFromTrack(p, followerId)
  if (target === 'mask' && f.type !== 'adjustment' && f.visual.mask.shape === 'none') throw new Error('Add a mask to the clip first')
  const raw = trackedPointAt(p, src, at)
  const pt = raw ? followerPoint(p, f, { target }, raw) : null
  if (!pt) throw new Error('No tracking data at that time')
  const local = at - f.start
  const [px, py, psx, psy] = linkPaths({ target } as TrackingLink)
  const fx = evaluateProperty(f, px, local) ?? 0.5
  const fy = evaluateProperty(f, py, local) ?? 0.5
  f.trackingLink = {
    sourceClipId: sourceId,
    target,
    offsetX: fx - pt.x,
    offsetY: fy - pt.y,
    followScale: !!opts.followScale,
    refSize: pt.size,
    baseScaleX: evaluateProperty(f, psx, local) ?? 1,
    baseScaleY: evaluateProperty(f, psy, local) ?? 1
  }
  if (opts.followRotation) {
    f.trackingLink.followRotation = true
    f.trackingLink.refRotation = pt.rot
    f.trackingLink.baseRotation = evaluateProperty(f, trackedRotationPath({ target }), local) ?? 0
  }
  regenerateTrackingKeyframes(p, followerId)
}

/** Stop following: removes the link and the generated keyframes, leaving the clip where it is at its start. */
export function detachFromTrack(p: Project, followerId: Id): void {
  const f = p.clips[followerId]
  if (!f || f.type === 'audio' || !f.trackingLink) return
  const mask = f.trackingLink.target === 'mask'
  const link = f.trackingLink
  if (link.followRotation) {
    // Keep the rotation the clip had when it was attached.
    if (mask) f.visual.mask.rotation = link.baseRotation ?? f.visual.mask.rotation
    else f.visual.transform.rotation = link.baseRotation ?? f.visual.transform.rotation
    delete f.keyframes[trackedRotationPath(link)]
  }
  for (const path of linkPaths(f.trackingLink)) {
    const keys = f.keyframes[path]
    if (keys?.length) {
      // Keep the position the clip had at its first frame as its static value.
      const v = keys[0].value
      if (mask) {
        if (path.endsWith('centerX')) f.visual.mask.centerX = v
        else if (path.endsWith('centerY')) f.visual.mask.centerY = v
      } else if (path.endsWith('.x')) f.visual.transform.x = v
      else if (path.endsWith('.y')) f.visual.transform.y = v
    }
    delete f.keyframes[path]
  }
  f.trackingLink = null
}

/** Store tracking data on a video clip and refresh every clip following it. */
export function setClipTracking(p: Project, clipId: Id, data: TrackingData | null): void {
  const c = p.clips[clipId]
  if (!c || c.type !== 'video') throw new Error('Only video clips can be tracked')
  c.tracking = data
  for (const other of Object.values(p.clips)) {
    if (other.type === 'audio' || other.trackingLink?.sourceClipId !== clipId) continue
    if (data) regenerateTrackingKeyframes(p, other.id)
    else detachFromTrack(p, other.id)
  }
}

/** Clips following a given tracked clip. */
export function followersOf(p: Project, clipId: Id): Id[] {
  return Object.values(p.clips)
    .filter((c) => c.type !== 'audio' && c.trackingLink?.sourceClipId === clipId)
    .map((c) => c.id)
}

/** Refresh all followers (e.g. after the tracked clip was moved, trimmed or re-timed). */
export function refreshAllTrackingLinks(p: Project): void {
  for (const c of Object.values(p.clips)) {
    if (c.type === 'audio' || !c.trackingLink) continue
    const src = p.clips[c.trackingLink.sourceClipId]
    if (!src || src.type !== 'video' || !src.tracking) detachFromTrack(p, c.id)
    else regenerateTrackingKeyframes(p, c.id)
  }
}


/**
 * Called by the editor store after every edit: regenerate a follower's keyframes
 * when its tracked clip changed (moved, trimmed, re-timed, re-tracked,
 * transformed) or the follower itself moved or was trimmed.
 */
export function syncTrackingAfterEdit(prev: Project, draft: Project): void {
  for (const c of Object.values(draft.clips)) {
    if (c.type === 'audio' || !c.trackingLink) continue
    const src = draft.clips[c.trackingLink.sourceClipId]
    if (!src || src.type !== 'video' || !src.tracking) {
      detachFromTrack(draft, c.id)
      continue
    }
    const before = prev.clips[c.id]
    const srcBefore = prev.clips[src.id]
    const changed =
      !before ||
      !srcBefore ||
      before.start !== c.start ||
      before.duration !== c.duration ||
      !sameSource(srcBefore, src) ||
      prev.settings !== draft.settings ||
      before.trackingLink !== c.trackingLink
    if (changed) regenerateTrackingKeyframes(draft, c.id)
  }
}

function sameSource(a: Clip, b: Clip): boolean {
  if (a === b) return true
  if (a.type !== 'video' || b.type !== 'video') return false
  return (
    a.start === b.start &&
    a.duration === b.duration &&
    a.sourceIn === b.sourceIn &&
    a.speed === b.speed &&
    a.speedCurve === b.speedCurve &&
    a.reverse === b.reverse &&
    a.tracking === b.tracking &&
    a.visual === b.visual &&
    a.keyframes === b.keyframes &&
    a.trackId === b.trackId
  )
}
