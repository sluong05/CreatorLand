/**
 * Direct (FFmpeg-native) export planning.
 *
 * Most real timelines are "cuts of camera footage + titles / scoreboards /
 * logos on top". Rendering those frame by frame in the browser and piping RGBA
 * to FFmpeg is slow (decode → canvas → readback → IPC → encode for every frame).
 * When the timeline can be expressed as
 *
 *   base   = a sequence of plain, full-frame video segments (speed 1, forward,
 *            no transform / effects / transition) or solid background gaps
 *   above  = everything else, which must be static for stretches of frames
 *            (text, images, shapes without per-frame animation)
 *
 * FFmpeg decodes and trims the source itself, and the layers above are drawn
 * ONCE per distinct state by the app's own compositor (so text looks exactly
 * like the preview) and overlaid as PNGs.
 *
 * Frames that can't be expressed that way (a transition, picture-in-picture,
 * an effect on the footage, ...) don't stop the fast path: they become
 * `render` segments, drawn by the app's own frame renderer (the same pixels
 * the frame-by-frame export would produce) and spliced between the FFmpeg
 * cuts. Like a "smart render" in other editors, only the short windows that
 * need it are rendered; long cut-only stretches stay fast. When most of the
 * export would need rendering anyway (or a clip changes speed, which spans
 * whole clips), this returns a reason and the export uses the frame renderer
 * for everything as before.
 *
 * Pure: works on resolved frames (core/composition/resolve.ts), unit-tested in
 * tests/core/directPlan.test.ts. The FFmpeg graph is built in main
 * (src/main/export/direct.ts).
 */
import type { ResolvedFrame, VisualLayer } from '../composition/resolve'

export interface DirectVideoSegment {
  kind: 'video'
  mediaId: string
  /** First output frame (index into the export's frames). */
  startFrame: number
  frames: number
  /** Source time (µs) the preview shows at the segment's first output frame. */
  sourceTimeUs: number
  /** Every frame shows that one source frame (freeze frame, or holding the last frame past the end of the file). */
  still?: boolean
  /** Source size, to scale to the canvas. */
  sourceWidth: number
  sourceHeight: number
}

export interface DirectColorSegment {
  kind: 'color'
  color: string
  startFrame: number
  frames: number
}

/** Frames the app renders itself (whole picture, titles included) and FFmpeg splices in. */
export interface DirectRenderSegment {
  kind: 'render'
  startFrame: number
  frames: number
}

export type DirectSegment = DirectVideoSegment | DirectColorSegment | DirectRenderSegment

export interface DirectOverlayGroup {
  startFrame: number
  frames: number
  /** Output frame whose layers above the base are drawn for the whole group; null = nothing above the base. */
  renderFrame: number | null
  /** Groups with the same key draw the same pixels (rendered once). */
  key: string
}

export interface DirectPlan {
  segments: DirectSegment[]
  overlays: DirectOverlayGroup[]
}

export type DirectPlanResult = { ok: true; plan: DirectPlan } | { ok: false; reason: string }

/** More base segments than this (e.g. a speed ramp, frame-by-frame edits) → use the frame renderer. */
export const MAX_DIRECT_SEGMENTS = 200
/** More distinct overlay states than this (animated titles) → use the frame renderer. */
export const MAX_OVERLAY_IMAGES = 1500
/** More rendered frames than this share of the export → the frame renderer alone is as fast. */
export const MAX_RENDERED_SHARE = 0.5

const near = (a: number, b: number, tol = 0.5) => Math.abs(a - b) <= tol

/** Why a video layer can't be the plain full-frame base, or null when it can. */
export function plainBaseProblem(L: VisualLayer, frame: ResolvedFrame): string | null {
  if (L.type !== 'video') return 'not video'
  if (!L.mediaId || L.sourceTime == null) return 'no media'
  const b = L.box
  if (!near(b.cx, frame.width / 2) || !near(b.cy, frame.height / 2) || !near(b.width, frame.width) || !near(b.height, frame.height)) return 'video does not fill the canvas'
  if (Math.abs(b.rotation) > 1e-6 || b.flipH || b.flipV) return 'rotated or flipped video'
  if (L.opacity < 0.9999 || L.blendMode !== 'normal') return 'video opacity or blend mode'
  if (L.crop.left || L.crop.top || L.crop.right || L.crop.bottom) return 'cropped video'
  if (L.cornerRadius > 0 || (L.border.enabled && L.border.width > 0) || L.shadow.enabled || L.backgroundColor) return 'video border, corners or shadow'
  if (L.mask.shape !== 'none' || L.chromaKey.enabled) return 'video mask or chroma key'
  if (L.filter && L.filter.intensity > 0) return 'video filter'
  if (L.effects.length) return 'video effects'
  if (L.transition) return 'transition'
  if (L.stabilize) return 'stabilized video'
  if (L.frameMix) return 'smooth slow-mo or speed blur'
  if (L.motionBlur) return 'motion blur'
  for (const v of Object.values(L.adjustments ?? {})) if (typeof v === 'number' && Math.abs(v) > 1e-4) return 'video colour adjustments'
  if (L.color) return 'video color grade (HSL, curves or wheels)'
  return null
}

/** Stable description of what an overlay layer draws (frame-local `time` only matters for animated effects). */
function layerKey(L: VisualLayer): string {
  const { time, z: _z, ...rest } = L
  const animated = L.effects.length > 0 || !!L.transition
  return JSON.stringify(animated ? { ...rest, time } : rest)
}

/**
 * Plan a direct render of `frameCount` output frames. `frameAt(i)` resolves
 * output frame i (timeline time `timeAt(i)` µs).
 */
export function planDirect(
  frameCount: number,
  frameAt: (i: number) => ResolvedFrame,
  timeAt: (i: number) => number,
  opts: { maxRenderedShare?: number } = {}
): DirectPlanResult {
  const fail = (reason: string): DirectPlanResult => ({ ok: false, reason })
  const segments: DirectSegment[] = []
  const overlays: DirectOverlayGroup[] = []
  const keys = new Set<string>()
  let seg: (DirectSegment & { clipId?: string; t0?: number }) | null = null
  let grp: DirectOverlayGroup | null = null
  let lastSt = -1
  let lastT = 0
  /** A clip's source ran out: its remaining frames must hold one source time. */
  let mustHold = false
  let rendered = 0
  let firstProblem: string | null = null
  const maxRendered = Math.floor(frameCount * (opts.maxRenderedShare ?? MAX_RENDERED_SHARE))
  for (let i = 0; i < frameCount; i++) {
    const f = frameAt(i)
    const t = timeAt(i)
    let base: VisualLayer | null = null
    let above = f.layers
    let problem: string | null = null
    if (f.layers.length && f.layers[0].type === 'video') {
      problem = plainBaseProblem(f.layers[0], f)
      base = f.layers[0]
      above = f.layers.slice(1)
    }
    for (const L of above) {
      if (problem) break
      if (L.type === 'video') problem = 'video above another layer (picture-in-picture)'
      else if (L.type === 'adjustment') problem = 'adjustment layer'
      else if (L.blendMode !== 'normal') problem = 'blend mode on a title or image'
      else if (L.motionBlur) problem = 'motion blur on a title or image'
    }
    if (!problem && !base && f.background.type === 'blur' && above.some((l) => l.type === 'image')) problem = 'blurred background behind an image'

    if (problem) {
      // ---- the app renders this frame (whole picture); nothing is overlaid on it
      firstProblem ??= problem
      if (++rendered > maxRendered) return fail(firstProblem)
      if (seg && seg.kind === 'render') seg.frames++
      else {
        seg = { kind: 'render', startFrame: i, frames: 1 }
        segments.push(seg)
      }
      mustHold = false
      lastSt = -1
    } else if (base) {
      // ---- base segments
      const st = base.sourceTime!
      type Seg = DirectVideoSegment & { clipId?: string; t0?: number }
      const prev = seg as Seg | DirectColorSegment | DirectRenderSegment | null
      const same: Seg | null = prev && prev.kind === 'video' && prev.clipId === base.clipId && prev.mediaId === base.mediaId ? prev : null
      const held = !!same && st === same.sourceTimeUs && (same.frames === 1 || !!same.still)
      const continues = !!same && !same.still && near(st - same.sourceTimeUs, t - same.t0!, 2)
      if (mustHold && same && !held) return fail('clip speed or reverse')
      if (!same) mustHold = false
      if (same && held) {
        same.still = true
        same.frames++
      } else if (same && continues) same.frames++
      else {
        // Same clip but neither playing at normal speed nor holding a frame: speed change, ramp or reverse.
        // The one exception: the source ran out (its time stops just before the end), and the
        // next frames must then hold that time.
        if (same && st !== lastSt) {
          const ranOut = st > lastSt && st - lastSt < t - lastT
          if (!ranOut || mustHold) return fail('clip speed or reverse')
          mustHold = true
        }
        seg = { kind: 'video', mediaId: base.mediaId!, startFrame: i, frames: 1, sourceTimeUs: st, sourceWidth: base.sourceWidth, sourceHeight: base.sourceHeight, clipId: base.clipId, t0: t }
        segments.push(seg)
      }
      lastSt = st
      lastT = t
    } else {
      const color = f.background.type === 'color' ? f.background.color : '#000000'
      if (seg && seg.kind === 'color' && seg.color === color) seg.frames++
      else {
        seg = { kind: 'color', color, startFrame: i, frames: 1 }
        segments.push(seg)
      }
    }
    if (segments.length > MAX_DIRECT_SEGMENTS) return fail(rendered ? 'too many cuts or transitions' : 'too many cuts or speed changes')

    // ---- overlay groups (rendered frames already contain everything)
    const key = problem || !above.length ? '' : above.map(layerKey).join('\n')
    if (grp && grp.key === key) grp.frames++
    else {
      grp = { startFrame: i, frames: 1, renderFrame: key ? i : null, key }
      overlays.push(grp)
      if (key) keys.add(key)
      if (keys.size > MAX_OVERLAY_IMAGES) return fail('animated titles or images')
    }
  }
  // Strip planning-only fields.
  const clean = segments.map((s) => {
    const { clipId: _c, t0: _t, ...rest } = s as DirectSegment & { clipId?: string; t0?: number }
    return rest as DirectSegment
  })
  return { ok: true, plan: { segments: clean, overlays } }
}

/** Frames of a plan the app renders itself. */
export const renderedFrames = (plan: DirectPlan) => plan.segments.reduce((n, s) => n + (s.kind === 'render' ? s.frames : 0), 0)
