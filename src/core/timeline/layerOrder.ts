/**
 * Layer order commands (stream 3A):
 *  - VE-042: bring a clip forward / to the front, send it backward / to the
 *    back. Tracks are drawn top-first, so "forward" means a track with a lower
 *    index. The clip moves past the next layer that overlaps it in time (onto
 *    a free track there, or a new one), keeping its start time.
 *  - VE-026: move an overlay clip onto the main track (ripple insert at its
 *    start, pushing later clips right) and lift a main-track clip onto an
 *    overlay track above the main track.
 *
 * The main track stays the bottom layer: nothing is sent below it, and
 * forward / backward never drop clips onto it (use Move to main track).
 * Like every op in core/timeline, these MUTATE the project.
 */
import { clipEnd, getTrack, isRangeFree, overlappingClips, trackAcceptsClip, trackIndex } from '../model/queries'
import type { Clip, Id, Project, Track } from '../model/types'
import { TimelineError, addTrack, moveClips } from './operations'
import { trackKindForClipType } from './placement'
import { insertPointFor, mainTrack, rippleInsertClips, type RippleInsertResult } from './rippleInsert'

export type LayerMove = 'forward' | 'front' | 'backward' | 'back'

function requireLayerClip(p: Project, id: Id): Clip {
  const c = p.clips[id]
  if (!c) throw new TimelineError('Clip not found')
  if (c.type === 'audio') throw new TimelineError('Audio clips have no layer order')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  return c
}

/** Tracks (by index) holding something that overlaps `c` in time, other than `c`. */
function overlapIndexes(p: Project, c: Clip): number[] {
  const out: number[] = []
  p.tracks.forEach((t, i) => {
    if (t.kind === 'audio' || t.id === c.trackId) return
    if (overlappingClips(p, t.id, c.start, clipEnd(c), new Set([c.id])).length) out.push(i)
  })
  return out
}

/** A track that can take `c` at its current time: visual, unlocked, not main, adjustment-ness matching. */
function canHold(p: Project, t: Track, c: Clip, mainId: Id | undefined): boolean {
  if (t.locked || t.id === mainId || !trackAcceptsClip(t.kind, c.type)) return false
  if (!!t.adjustment !== (c.type === 'adjustment')) return false
  return isRangeFree(p, t.id, c.start, c.duration, new Set([c.id]))
}

function moveToTrack(p: Project, c: Clip, trackId: Id): void {
  moveClips(p, [c.id], 0, trackIndex(p, trackId) - trackIndex(p, c.trackId))
}

/**
 * Move one clip in the layer stack. Returns the id of the track it ended on.
 * Throws a TimelineError ("Already in front" ...) when there is nothing to pass.
 */
export function moveLayer(p: Project, id: Id, how: LayerMove): Id {
  const c = requireLayerClip(p, id)
  const mainId = mainTrack(p)?.id
  const ci = trackIndex(p, c.trackId)
  const over = overlapIndexes(p, c)
  if (how === 'forward' || how === 'front') {
    const above = over.filter((i) => i < ci)
    if (!above.length) throw new TimelineError('Already in front of every layer it overlaps')
    // The layer to pass, and the next overlapping layer beyond it (the clip must stay below that one for "forward").
    const pass = how === 'front' ? above[0] : above[above.length - 1]
    const limit = how === 'front' ? -1 : (above.filter((i) => i < pass).pop() ?? -1)
    for (let i = pass - 1; i > limit; i--) {
      const t = p.tracks[i]
      if (canHold(p, t, c, mainId)) {
        moveToTrack(p, c, t.id)
        return t.id
      }
    }
    const t = addTrack(p, trackKindForClipType(c.type), pass)
    moveToTrack(p, c, t.id)
    return t.id
  }
  if (c.trackId === mainId) throw new TimelineError('The main track is already the bottom layer')
  const mainIndex = mainId ? trackIndex(p, mainId) : p.tracks.length
  // Layers below that overlap it; the main track can be passed only by staying above it.
  const below = over.filter((i) => i > ci && i < mainIndex)
  if (!below.length) throw new TimelineError(mainId && over.includes(mainIndex) ? 'Already right above the main track' : 'Already behind every layer it overlaps')
  const pass = how === 'back' ? below[below.length - 1] : below[0]
  const limit = how === 'back' ? mainIndex : (below.find((i) => i > pass) ?? mainIndex)
  for (let i = pass + 1; i < limit; i++) {
    const t = p.tracks[i]
    if (canHold(p, t, c, mainId)) {
      moveToTrack(p, c, t.id)
      return t.id
    }
  }
  const t = addTrack(p, trackKindForClipType(c.type), pass + 1)
  moveToTrack(p, c, t.id)
  return t.id
}

/** Apply `moveLayer` to several clips (front-most first for forward moves, so they keep their order). */
export function moveLayers(p: Project, ids: readonly Id[], how: LayerMove): number {
  const live = ids.filter((id) => p.clips[id] && p.clips[id].type !== 'audio')
  if (!live.length) throw new TimelineError('Select a video, photo, text or sticker clip')
  const up = how === 'forward' || how === 'front'
  const ordered = [...live].sort((a, b) => (trackIndex(p, p.clips[a].trackId) - trackIndex(p, p.clips[b].trackId)) * (up ? 1 : -1))
  let moved = 0
  let lastError: unknown = null
  for (const id of ordered) {
    try {
      moveLayer(p, id, how)
      moved++
    } catch (e) {
      lastError = e
    }
  }
  if (!moved) throw lastError instanceof Error ? lastError : new TimelineError('Nothing to move')
  return moved
}

/** Whether `moveToMainTrack` applies: a video/photo/compound clip on another visual track, with a main track to go to. */
export function canMoveToMain(p: Project, id: Id): boolean {
  const c = p.clips[id]
  const main = mainTrack(p)
  return !!c && !!main && c.trackId !== main.id && (c.type === 'video' || c.type === 'image' || c.type === 'compound')
}

/** VE-026: put an overlay clip on the main track at its start time (nearest edge if inside a clip), pushing what follows right. */
export function moveToMainTrack(p: Project, id: Id): RippleInsertResult {
  const c = p.clips[id]
  if (!c) throw new TimelineError('Clip not found')
  const main = mainTrack(p)
  if (!main) throw new TimelineError('There is no main track')
  if (c.trackId === main.id) throw new TimelineError('The clip is already on the main track')
  if (!(c.type === 'video' || c.type === 'image' || c.type === 'compound')) throw new TimelineError('Only video, photo and compound clips go on the main track')
  return rippleInsertClips(p, [id], main.id, insertPointFor(p, main.id, c.start, new Set([id])))
}

/** VE-026: lift a main-track clip onto the nearest free overlay track above the main track (a new one if none). Returns that track's id. */
export function moveToOverlay(p: Project, id: Id): Id {
  const c = requireLayerClip(p, id)
  const main = mainTrack(p)
  if (!main || c.trackId !== main.id) throw new TimelineError('The clip is not on the main track')
  const mi = trackIndex(p, main.id)
  for (let i = mi - 1; i >= 0; i--) {
    const t = p.tracks[i]
    if (canHold(p, t, c, main.id)) {
      moveToTrack(p, c, t.id)
      return t.id
    }
  }
  const t = addTrack(p, trackKindForClipType(c.type), mi)
  moveToTrack(p, c, t.id)
  return t.id
}

/** Track index of a clip's end-to-end layer (for tests / UI): 0 = top. */
export function layerIndex(p: Project, id: Id): number {
  const c = p.clips[id]
  return c ? trackIndex(p, c.trackId) : -1
}
