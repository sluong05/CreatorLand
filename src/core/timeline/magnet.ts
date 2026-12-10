/**
 * Main-track magnet and linkage (CapCut-style main track).
 *
 * - Magnet (`settings.mainMagnet`, P): the main track (`mainTrack()`, the
 *   bottom-most non-adjustment video track) stays packed from 0 with no gaps.
 *   `afterEditLinkage` runs after every `editorStore.apply`, so any edit that
 *   would open a gap there (delete, trim, move, split + delete...) closes it.
 *   Dragging within the main track reorders by insertion (`reorderMainTrack`).
 * - Linkage (`settings.linkage`, default on): clips on tracks above the main
 *   track that START inside a main-track clip are attached to it, and
 *   separated audio (`AudioClip.linkedClipId`) is attached to its video. When
 *   an edit moves a main-track clip (or a video with separated audio), its
 *   attached clips move by the same amount in the same undo step, unless the
 *   edit moved them itself. If an attached clip would land on a taken spot it
 *   goes to a free (or new) track instead, so nothing is overwritten.
 *
 * Attachments are worked out on the project BEFORE the edit, so an overlay
 * belongs to the clip it was over when the edit started.
 *
 * Like every op in core/timeline, these MUTATE the project.
 */
import { clipEnd, clipsOnTrack, getTrack, isRangeFree, trackIndex } from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, Id, Project } from '../model/types'
import { TimelineError, findOrCreateTrackFor, pruneTransitions } from './operations'
import { mainTrack } from './rippleInsert'

export function magnetOn(p: Pick<Project, 'settings'> & Partial<Pick<Project, 'openSequences'>>): boolean {
  // Inside a compound clip the sequence keeps its own layout (no main-track packing).
  if (p.openSequences?.length) return false
  return p.settings.mainMagnet === true
}

export function linkageOn(p: Pick<Project, 'settings'>): boolean {
  return p.settings.linkage !== false
}

export function setMainMagnet(p: Project, on: boolean): void {
  p.settings.mainMagnet = on
}

export function setLinkage(p: Project, on: boolean): void {
  p.settings.linkage = on
}

/** Is `clip` on the project's main track? */
export function isOnMainTrack(p: Project, clip: Pick<Clip, 'trackId'>): boolean {
  const m = mainTrack(p)
  return !!m && clip.trackId === m.id
}

/**
 * Clips attached to each of `leaders` (main-track clips and videos with
 * separated audio): clips on tracks above the main track that start inside a
 * main-track leader, and audio linked to a video leader.
 */
export function attachments(p: Project, leaders: Iterable<Id>): Map<Id, Id[]> {
  const out = new Map<Id, Id[]>()
  const main = mainTrack(p)
  const mi = main ? trackIndex(p, main.id) : -1
  const leaderSet = new Set(leaders)
  const mainLeaders = main ? clipsOnTrack(p, main.id).filter((c) => leaderSet.has(c.id)) : []
  const push = (leader: Id, id: Id) => {
    const arr = out.get(leader)
    if (arr) arr.push(id)
    else out.set(leader, [id])
  }
  if (mainLeaders.length || leaderSet.size) {
    const upper = new Set(p.tracks.slice(0, Math.max(0, mi)).map((t) => t.id))
    for (const c of Object.values(p.clips)) {
      if (leaderSet.has(c.id)) continue
      if (mainLeaders.length && upper.has(c.trackId)) {
        // Leaders on the main track never overlap, so at most one contains c.start.
        const m = mainLeaders.find((l) => l.start <= c.start && c.start < clipEnd(l))
        if (m) push(m.id, c.id)
      }
      if (c.type === 'audio' && c.linkedClipId && leaderSet.has(c.linkedClipId)) {
        const v = p.clips[c.linkedClipId]
        if (v && v.type === 'video' && v.audioDetached) push(v.id, c.id)
      }
    }
  }
  return out
}

/** Clips that would be leaders for linkage: main-track clips and videos with separated audio. */
function isLeader(p: Project, c: Clip, mainId: Id | null): boolean {
  return c.trackId === mainId || (c.type === 'video' && !!c.audioDetached)
}

/**
 * Everything that should travel with `ids` when they are dragged with linkage
 * on (not including `ids` themselves): attached overlays and separated audio,
 * followed transitively (an attached video's own separated audio comes too).
 * Clips on locked tracks are left out.
 */
export function linkedCompanions(p: Project, ids: readonly Id[]): Id[] {
  if (!linkageOn(p)) return []
  const mainId = mainTrack(p)?.id ?? null
  const seen = new Set(ids)
  const out: Id[] = []
  let frontier = ids.filter((id) => p.clips[id] && isLeader(p, p.clips[id], mainId))
  while (frontier.length) {
    const att = attachments(p, frontier)
    const next: Id[] = []
    for (const list of att.values())
      for (const id of list) {
        if (seen.has(id)) continue
        seen.add(id)
        const c = p.clips[id]
        if (getTrack(p, c.trackId)?.locked) continue
        out.push(id)
        if (c.type === 'video' && c.audioDetached) next.push(id)
      }
    frontier = next
  }
  return out
}

/** Close every gap on a track: its clips are packed from 0 in their current order. Locked tracks are left alone. */
export function packTrack(p: Project, trackId: Id): void {
  const t = getTrack(p, trackId)
  if (!t || t.locked) return
  let pos: Micros = 0
  for (const c of clipsOnTrack(p, trackId)) {
    if (c.start !== pos) c.start = pos
    pos = clipEnd(c)
  }
  pruneTransitions(p)
}

/**
 * Move attached clips by the same amount their leader moved between `prev`
 * and `draft`. Clips the edit already moved or re-tracked are left as the
 * edit put them. An attached clip that would overlap another clip moves to a
 * free or new track of its kind.
 */
export function followLinkage(prev: Project, draft: Project): void {
  if (!linkageOn(draft)) return
  const mainId = mainTrack(prev)?.id ?? null
  const deltas = new Map<Id, Micros>()
  for (const c of Object.values(prev.clips)) {
    if (!isLeader(prev, c, mainId)) continue
    const n = draft.clips[c.id]
    if (n && n.start !== c.start) deltas.set(c.id, n.start - c.start)
  }
  if (!deltas.size) return
  const moved: Clip[] = []
  const done = new Set<Id>(deltas.keys())
  let frontier = deltas
  while (frontier.size) {
    const att = attachments(prev, frontier.keys())
    const next = new Map<Id, Micros>()
    for (const [leader, list] of att) {
      const d = frontier.get(leader)!
      for (const id of list) {
        if (done.has(id)) continue
        done.add(id)
        const before = prev.clips[id]
        const now = draft.clips[id]
        // Deleted, or the edit placed it itself: leave it.
        if (!now || now.start !== before.start || now.trackId !== before.trackId) continue
        if (getTrack(draft, now.trackId)?.locked) continue
        now.start = Math.max(0, now.start + d)
        moved.push(now)
        if (now.type === 'video' && now.audioDetached) next.set(now.id, d)
      }
    }
    frontier = next
  }
  if (!moved.length) return
  // Nothing may overlap: a follower that lands on a taken spot goes to a free/new track.
  moved.sort((a, b) => a.start - b.start)
  for (const c of moved) {
    if (isRangeFree(draft, c.trackId, c.start, c.duration, new Set([c.id]))) continue
    const own = draft.clips[c.id]
    const t = findOrCreateTrackFor(draft, own.type, own.start, own.duration)
    own.trackId = t.id
  }
  pruneTransitions(draft)
}

export interface AfterEditOptions {
  /** false: the edit placed linked clips itself (a drag gesture); don't move them again. */
  linkage?: boolean
}

/**
 * Post-pass run by `editorStore.apply` after every successful edit: packs
 * the main track when the magnet is on, then moves linked clips with their
 * leaders. Cheap when neither applies.
 */
export function afterEditLinkage(prev: Project, draft: Project, opts: AfterEditOptions = {}): void {
  if (magnetOn(draft)) {
    const m = mainTrack(draft)
    if (m) packTrack(draft, m.id)
  }
  if (opts.linkage !== false) followLinkage(prev, draft)
}

/**
 * Where on the main track a drag-reorder of `ids` dropped at time `at` goes:
 * the index among the other main-track clips (by their midpoints) and the
 * time of that slot in the current layout (for the drop marker).
 */
export function mainInsertSlot(p: Project, ids: readonly Id[], at: Micros): { index: number; at: Micros } {
  const main = mainTrack(p)
  if (!main) return { index: 0, at: 0 }
  const moving = new Set(ids)
  const others = clipsOnTrack(p, main.id).filter((c) => !moving.has(c.id))
  const index = others.filter((c) => c.start + c.duration / 2 < at).length
  const slot = index < others.length ? others[index].start : others.length ? clipEnd(others[others.length - 1]) : 0
  return { index, at: slot }
}

/**
 * Reorder by insertion on the main track: take `ids` (all on the main track)
 * out, put them back as one block at the slot nearest `at`, and pack the
 * track from 0 with no gaps. Linked clips follow through `afterEditLinkage`.
 */
export function reorderMainTrack(p: Project, ids: readonly Id[], at: Micros): void {
  const main = mainTrack(p)
  if (!main) throw new TimelineError('There is no main track')
  if (main.locked) throw new TimelineError('Track is locked')
  const moving = ids.map((id) => {
    const c = p.clips[id]
    if (!c) throw new TimelineError(`Clip ${id} not found`)
    if (c.trackId !== main.id) throw new TimelineError('Only main-track clips can be reordered')
    return c
  })
  if (!moving.length) return
  const { index } = mainInsertSlot(p, ids, at)
  const set = new Set(ids)
  const others = clipsOnTrack(p, main.id).filter((c) => !set.has(c.id))
  const block = [...moving].sort((a, b) => a.start - b.start)
  const order = [...others.slice(0, index), ...block, ...others.slice(index)]
  let pos: Micros = 0
  for (const c of order) {
    c.start = pos
    pos += c.duration
  }
  pruneTransitions(p)
}
