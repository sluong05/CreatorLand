/**
 * Render cache (PF-006, KB-047, EX-029): which frames of the timeline a cached
 * render can stand in for, and the content keys that say whether a cached
 * render still shows what the timeline shows.
 *
 * The timeline is cut into fixed segments of `SEGMENT_SECONDS` on the export
 * frame grid (`cacheFrameTime`, the same exact-NTSC rule as shared/export
 * `frameOffsetUs`). A segment's key is a SHA-256 of everything the renderer
 * draws for its frames: each frame's resolved layers (core/composition/resolve)
 * with the clip and media they come from, the canvas, frame rate, render size
 * and a version. Any edit that changes a pixel changes the key, so a cached
 * file is found again only for the same picture (content-addressed: undo
 * brings an old render back; nothing has to be "invalidated" explicitly).
 *
 * Pure: no DOM, no Electron. The renderer resolves the frames (with its own
 * text measurement) and hashes `segmentKeyInput` with `sha256Hex`.
 */
import type { ResolvedFrame, VisualLayer } from '../composition/resolve'
import { layerClip, flattenLayers } from '../composition/resolve'
import type { Clip, Id, MediaAsset, Project } from '../model/types'
import type { Micros } from '../model/time'

/** Bump when the renderer's output for the same resolved frame changes (old cache files then stop matching). */
export const RENDER_CACHE_VERSION = 1

/** Length of one cache segment (the unit that is rendered, stored and invalidated). */
export const SEGMENT_SECONDS = 2

/** Preview cache renders are at most this many px on the canvas' short side. */
export const PREVIEW_CACHE_SHORT_SIDE = 1080

/** A segment whose busiest frame costs at least this (see `frameCost`) is "heavy" (marked for rendering). */
export const HEAVY_COST = 5

/** Exact frame rate (29.97 → 30000/1001), like shared/export `exactFps`. */
export function exactRate(fps: number): number {
  const ntsc: Record<string, number> = { '23.976': 24000 / 1001, '29.97': 30000 / 1001, '59.94': 60000 / 1001, '119.88': 120000 / 1001 }
  const k = String(Math.round(fps * 1000) / 1000)
  if (ntsc[k]) return ntsc[k]
  return fps > 0 && Number.isFinite(fps) ? Math.round(fps * 1000) / 1000 : 30
}

/** Timeline time (µs) of frame `i` on the export grid (= shared/export frameOffsetUs). */
export function cacheFrameTime(i: number, fps: number): Micros {
  return Math.round((i * 1e6) / exactRate(fps))
}

/** Index of the grid frame showing at time `t` (the last frame starting at or before t). */
export function cacheFrameAt(t: Micros, fps: number): number {
  const r = exactRate(fps)
  let k = Math.max(0, Math.floor((t * r) / 1e6))
  while (k > 0 && cacheFrameTime(k, fps) > t) k--
  while (cacheFrameTime(k + 1, fps) <= t) k++
  return k
}

/** Frames per segment. */
export function segmentFrameCount(fps: number): number {
  return Math.max(1, Math.round(exactRate(fps) * SEGMENT_SECONDS))
}

export interface CacheSegment {
  index: number
  startFrame: number
  frames: number
  /** Timeline span [start, end) µs. */
  start: Micros
  end: Micros
}

export function segmentByIndex(index: number, fps: number, totalFrames: number): CacheSegment | null {
  const n = segmentFrameCount(fps)
  const startFrame = index * n
  if (index < 0 || startFrame >= totalFrames) return null
  const frames = Math.min(n, totalFrames - startFrame)
  return { index, startFrame, frames, start: cacheFrameTime(startFrame, fps), end: cacheFrameTime(startFrame + frames, fps) }
}

/** Grid frames covering [0, duration). */
export function totalCacheFrames(duration: Micros, fps: number): number {
  if (!(duration > 0)) return 0
  return Math.max(1, Math.ceil((duration * exactRate(fps)) / 1e6 - 1e-6))
}

/** Every segment of a timeline of `duration`. */
export function cacheSegments(duration: Micros, fps: number): CacheSegment[] {
  const total = totalCacheFrames(duration, fps)
  const out: CacheSegment[] = []
  for (let i = 0; ; i++) {
    const s = segmentByIndex(i, fps, total)
    if (!s) break
    out.push(s)
  }
  return out
}

/** Segments overlapping [from, to). */
export function segmentsInRange(duration: Micros, fps: number, from: Micros, to: Micros): CacheSegment[] {
  return cacheSegments(duration, fps).filter((s) => s.end > from && s.start < to)
}

/** Index of the segment containing time t. */
export function segmentIndexAt(t: Micros, fps: number): number {
  return Math.floor(cacheFrameAt(t, fps) / segmentFrameCount(fps))
}

/** Render scale for preview cache files (short side ≤ PREVIEW_CACHE_SHORT_SIDE, never upscaled). */
export function previewCacheScale(width: number, height: number): number {
  const short = Math.min(width, height)
  return short > PREVIEW_CACHE_SHORT_SIDE ? PREVIEW_CACHE_SHORT_SIDE / short : 1
}

// ---------------------------------------------------------------------------
// Cost (what is worth pre-rendering)
// ---------------------------------------------------------------------------

/** Rough cost of drawing one layer live (1 = a plain picture). */
function layerCost(L: VisualLayer): number {
  let c = 1
  if (L.effects.length) c += 2 * L.effects.length
  if (L.motionBlur) c += 4
  if (L.frameMix) c += 2 + L.frameMix.length / 2
  if (L.mask && L.mask.shape !== 'none') c += 1
  if (L.chromaKey?.enabled) c += 1
  if (L.color || L.filter || L.lut) c += 1
  if (L.matte) c += 2
  if (L.stabilize) c += 1
  if (L.transition?.shader) c += 2
  if (L.nested) c += 2
  return c
}

/** Cost of drawing a frame live, over every layer including those inside compound clips. */
export function frameCost(f: ResolvedFrame): number {
  let c = 0
  for (const L of flattenLayers(f)) c += layerCost(L)
  return c
}

// ---------------------------------------------------------------------------
// Content keys
// ---------------------------------------------------------------------------

export interface KeyContext {
  /** 'preview' (H.264 playback file) or 'export' (lossless window of a direct export). */
  purpose: 'preview' | 'export'
  /** Rendered picture size in px. */
  width: number
  height: number
  fps: number
  /** Renderer build / app version: a new version may draw differently. */
  version: string
  /**
   * Identity of user files the pictures read by name (imported LUT and font
   * content hashes, CO-011): replacing such a file under the same name changes
   * every key. Optional; omitted = none used.
   */
  assets?: string
}

const clipJson = new WeakMap<object, string>()
const mediaJson = new WeakMap<object, string>()

/** Clip fields that never change its picture (ids, name, grouping, sound). */
const CLIP_NOT_VISUAL = new Set(['id', 'trackId', 'name', 'groupId', 'mediaId', 'sequenceId', 'audio', 'audioDetached'])

function jsonOfClip(c: Clip): string {
  let s = clipJson.get(c)
  if (s == null) {
    const kf = c.keyframes ? Object.fromEntries(Object.entries(c.keyframes).filter(([k]) => !k.startsWith('audio.'))) : undefined
    const top = Object.fromEntries(Object.entries(c).filter(([k]) => !CLIP_NOT_VISUAL.has(k)))
    s = JSON.stringify({ ...top, keyframes: kf })
    clipJson.set(c, s)
  }
  return s
}

/** What identifies a media file's pixels (not its name, folder, thumbnails or analysis). */
function jsonOfMedia(m: MediaAsset): string {
  let s = mediaJson.get(m)
  if (s == null) {
    s = JSON.stringify([m.path, m.fileSize, m.fileMtimeMs, m.convertedPath ?? null, m.width ?? null, m.height ?? null, m.rotation ?? 0, m.fps ?? null, m.duration, m.missing ?? false])
    mediaJson.set(m, s)
  }
  return s
}

/**
 * The text whose hash is a segment's key: header, a table of the clips and
 * media the frames use (each once), then each frame's layers with clip / track
 * ids replaced by table indexes (ids don't change pixels).
 */
export function segmentKeyInput(p: Project, frames: readonly ResolvedFrame[], ctx: KeyContext): string {
  const clips: string[] = []
  const clipIndex = new Map<string, number>()
  const media: string[] = []
  const mediaIndex = new Map<string, number>()
  const indexOf = (table: string[], index: Map<string, number>, s: string): number => {
    let i = index.get(s)
    if (i == null) {
      i = table.push(s) - 1
      index.set(s, i)
    }
    return i
  }
  const sigFrame = (f: ResolvedFrame): unknown => ({ w: f.width, h: f.height, bg: f.background, l: f.layers.map(sigLayer) })
  const sigLayer = (L: VisualLayer): unknown => {
    const c = layerClip(p, L)
    const m = L.mediaId ? p.media[L.mediaId] : undefined
    const { clipId: _c, trackId: _t, srcClip: _s, nested, mediaId: _m, ...rest } = L
    return {
      ...rest,
      clip: c ? indexOf(clips, clipIndex, jsonOfClip(c)) : -1,
      media: m ? indexOf(media, mediaIndex, jsonOfMedia(m)) : L.mediaId ? `missing:${L.mediaId}` : -1,
      ...(nested ? { nested: sigFrame(nested) } : {})
    }
  }
  const body = frames.map((f) => JSON.stringify(sigFrame(f)))
  const head = JSON.stringify({ v: RENDER_CACHE_VERSION, ...ctx, settings: { w: p.settings.width, h: p.settings.height } })
  return [head, `clips:${clips.length}`, ...clips, `media:${media.length}`, ...media, `frames:${body.length}`, ...body].join('\n')
}

/** Hex SHA-256 (first 32 hex digits = 128 bits) of a string. */
export async function sha256Hex(s: string): Promise<string> {
  const data = new TextEncoder().encode(s)
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(buf).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Cache keys are 32 lowercase hex digits. */
export function isCacheKey(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)
}

// ---------------------------------------------------------------------------
// Cheap "did anything this segment depends on change?" check
// ---------------------------------------------------------------------------

/** Project fields that never change a picture. */
const NOT_VISUAL = new Set(['id', 'name', 'createdAt', 'updatedAt', 'schemaVersion', 'media', 'mediaFolders', 'clips', 'markers', 'range', 'cover', 'openSequences'])

/** Clips starting this long before / after a segment are counted as its dependencies (transitions reach across cuts). */
const DEP_PAD: Micros = 5_000_000

/**
 * The objects a segment's frames are computed from: every project field that
 * can affect pictures, and the clips (and their media) near the segment.
 * Edits replace objects (immer), so equal references (`sameDeps`) mean the
 * key is still valid and the frames need not be resolved again.
 */
export function segmentDeps(p: Project, seg: Pick<CacheSegment, 'start' | 'end'>): unknown[] {
  const out: unknown[] = []
  for (const k of Object.keys(p).sort()) if (!NOT_VISUAL.has(k)) out.push(k, (p as unknown as Record<string, unknown>)[k])
  const near: Clip[] = []
  for (const c of Object.values(p.clips)) if (c.start < seg.end + DEP_PAD && c.start + c.duration > seg.start - DEP_PAD) near.push(c)
  near.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  for (const c of near) {
    out.push(c)
    const mid = (c as { mediaId?: Id }).mediaId
    if (mid) out.push(p.media[mid])
  }
  return out
}

export function sameDeps(a: readonly unknown[] | null | undefined, b: readonly unknown[]): boolean {
  if (!a || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

// ---------------------------------------------------------------------------
// Ruler bar runs
// ---------------------------------------------------------------------------

export type SegmentState = 'cached' | 'heavy' | 'plain' | 'unknown'

/** Merge consecutive segments with the same state into runs (ruler drawing). */
export function stateRuns(states: readonly { start: Micros; end: Micros; state: SegmentState }[]): { start: Micros; end: Micros; state: SegmentState }[] {
  const out: { start: Micros; end: Micros; state: SegmentState }[] = []
  for (const s of states) {
    const last = out[out.length - 1]
    if (last && last.state === s.state && last.end === s.start) last.end = s.end
    else out.push({ ...s })
  }
  return out
}
