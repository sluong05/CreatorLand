/**
 * Split-screen layouts (FX-012, VE-038): put the selected photo / video clips
 * side by side in a grid of panels (2, 3, 4 or 9) as picture-in-picture
 * layers. Every clip starts at the earliest selected start, on its own video
 * track, and is cropped to its panel's aspect ratio and scaled into it, so
 * panels never overlap and never letterbox. One undo step; everything stays an
 * ordinary editable transform / crop.
 */
import { fittedSize } from '../composition/resolve'
import { clamp } from '../model/time'
import { isRangeFree } from '../model/queries'
import type { Id, ImageClip, Project, VideoClip } from '../model/types'
import { addTrack, TimelineError } from './operations'

export interface LayoutDef {
  id: string
  name: string
  rows: number
  cols: number
}

export const LAYOUTS: LayoutDef[] = [
  { id: '2-side', name: '2 side by side', rows: 1, cols: 2 },
  { id: '2-stack', name: '2 stacked', rows: 2, cols: 1 },
  { id: '3-side', name: '3 columns', rows: 1, cols: 3 },
  { id: '3-stack', name: '3 rows', rows: 3, cols: 1 },
  { id: '4-grid', name: '4 (2 × 2)', rows: 2, cols: 2 },
  { id: '9-grid', name: '9 (3 × 3)', rows: 3, cols: 3 }
]

export function layoutById(id: string): LayoutDef | undefined {
  return LAYOUTS.find((l) => l.id === id)
}

/** Panel rectangle (fractions of the canvas) of cell `i` (row-major) with `gap` (fraction of canvas height). */
export function layoutCell(l: LayoutDef, i: number, gap: number, aspect: number): { x: number; y: number; w: number; h: number } {
  const gy = Math.max(0, gap)
  const gx = gy / aspect
  const w = (1 - gx * (l.cols + 1)) / l.cols
  const h = (1 - gy * (l.rows + 1)) / l.rows
  const r = Math.floor(i / l.cols)
  const c = i % l.cols
  return { x: gx + c * (w + gx), y: gy + r * (h + gy), w, h }
}

type Media = VideoClip | ImageClip
const GEOMETRY_KEYS = /^visual\.(transform|crop)\./

/**
 * Arrange `clipIds` (video / photo clips, in the given order = panel order)
 * into layout `layoutId`. Returns the ids placed. Throws on bad input.
 */
export function applyLayout(p: Project, clipIds: readonly Id[], layoutId: string, gap = 0): Id[] {
  const l = layoutById(layoutId)
  if (!l) throw new TimelineError('Unknown layout')
  if (!Number.isFinite(gap) || gap < 0 || gap > 0.1) throw new TimelineError('Gap must be between 0 and 10%')
  const clips = clipIds.map((id) => p.clips[id]).filter((c): c is Media => !!c && (c.type === 'video' || c.type === 'image'))
  if (clips.length < 2) throw new TimelineError('Select 2 or more video or photo clips for a split screen')
  const n = l.rows * l.cols
  if (clips.length > n) throw new TimelineError(`This layout has ${n} panels; select at most ${n} clips`)
  for (const c of clips) if (p.tracks.find((t) => t.id === c.trackId)?.locked) throw new TimelineError('A selected clip is on a locked track')
  const W = p.settings.width
  const H = p.settings.height
  const t0 = Math.min(...clips.map((c) => c.start))
  const ids = new Set(clips.map((c) => c.id))
  // Detach the clips first so they don't block each other while being placed.
  const home = new Map(clips.map((c) => [c.id, c.trackId]))
  for (const c of clips) c.trackId = '__layout__'
  const used = new Set<Id>()
  clips.forEach((c, i) => {
    // Track: its own when free there, else a free video track (not adjustment / used), else a new one on top.
    const own = home.get(c.id)!
    const free = (tid: Id) => !used.has(tid) && isRangeFree(p, tid, t0, c.duration, ids)
    let track = free(own) ? own : null
    if (!track) {
      const homeIdx = p.tracks.findIndex((t) => t.id === own)
      const cands = p.tracks.filter((t, k) => t.kind === 'video' && !t.adjustment && !t.locked && k < homeIdx).reverse()
      track = cands.find((t) => free(t.id))?.id ?? addTrack(p, 'video', 0).id
    }
    used.add(track)
    c.trackId = track
    c.start = t0
    // Geometry: crop to the panel's aspect, fit, scale into the panel.
    const cell = layoutCell(l, i, gap, W / H)
    const m = p.media[c.mediaId]
    let mw = m?.width ?? W
    let mh = m?.height ?? H
    if (m?.rotation === 90 || m?.rotation === 270) [mw, mh] = [mh, mw]
    const cellAspect = (cell.w * W) / (cell.h * H)
    const srcAspect = mw / mh
    const crop = { left: 0, top: 0, right: 0, bottom: 0 }
    if (srcAspect > cellAspect) crop.left = crop.right = clamp((1 - cellAspect / srcAspect) / 2, 0, 0.49)
    else crop.top = crop.bottom = clamp((1 - srcAspect / cellAspect) / 2, 0, 0.49)
    const visW = mw * (1 - crop.left - crop.right)
    const visH = mh * (1 - crop.top - crop.bottom)
    const fit = fittedSize('fit', visW, visH, W, H)
    const s = (cell.w * W) / fit.width
    c.visual.fit = 'fit'
    c.visual.crop = crop
    c.visual.transform = { ...c.visual.transform, x: cell.x + cell.w / 2, y: cell.y + cell.h / 2, scaleX: s, scaleY: s, lockAspect: true, rotation: 0, flipH: false, flipV: false }
    for (const k of Object.keys(c.keyframes)) if (GEOMETRY_KEYS.test(k)) delete c.keyframes[k]
    c.groupId = null
  })
  // Transitions of moved clips no longer sit on a cut.
  for (const [id, tr] of Object.entries(p.transitions)) if (ids.has(tr.fromClipId) || ids.has(tr.toClipId)) delete p.transitions[id]
  return clips.map((c) => c.id)
}
