/**
 * Compound clips / nested sequences (TL-019).
 *
 * A compound clip (`CompoundClip`) plays a span of a nested sequence stored in
 * `project.sequences[id]` (its own tracks, clips, transitions and markers; the
 * canvas is the project canvas). `sourceIn` / `speed` map timeline time to
 * sequence time exactly like a media clip maps to its file, so trim, split,
 * move and speed are the ordinary operations; both halves of a split
 * reference the same sequence with different in-points.
 *
 * Editing inside ("open") swaps the sequence into the project's top-level
 * `tracks` / `clips` / `transitions` / `markers` and stashes the parent's in
 * `project.openSequences` (a stack), so every existing operation, the
 * timeline UI and the preview work on it unchanged and each edit is an
 * ordinary undo step. Opening / closing are undo steps too. Saves and exports
 * always use `rootView()` (all levels closed).
 *
 * Rendering (core/composition/resolve.ts) resolves the sequence at
 * `sourceIn + local × speed` into a nested frame that the compositor draws to
 * a canvas-sized picture before applying the compound's own visual props;
 * the audio mix flattens the sequence's segments into the parent timeline.
 */
import { cloneModel, createId } from '../model/ids'
import { sliceKeyframes } from '../model/keyframes'
import { createAudioProps, createVisualProps } from '../model/factories'
import { clipEnd, getTrack, isMediaClip, isRangeFree, isVisualTrackKind, sequenceContent, timelineDuration, trackAcceptsClip, trackIndex } from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, CompoundClip, Id, KeyframeMap, Project, Sequence, Track, Transition } from '../model/types'
import { shiftWords } from '../text/words'
import { retimeCurvedClip } from '../speed/speedOps'
import { addTrack, findOrCreateTrackFor, MIN_CLIP_DURATION, pruneTransitions, TimelineError } from './operations'

/** Deepest allowed nesting (a compound inside a compound inside ...). */
export const MAX_COMPOUND_DEPTH = 8

/** The parts of a project that make up one timeline. */
export type TimelineContent = Pick<Project, 'tracks' | 'clips' | 'transitions' | 'markers'>

export function isCompoundClip(c: Clip | undefined | null): c is CompoundClip {
  return !!c && c.type === 'compound'
}

/** Ids of the sequences currently open for editing (outermost first). */
export function openSequenceIds(p: Pick<Project, 'openSequences'>): Id[] {
  return (p.openSequences ?? []).map((f) => f.sequenceId)
}

export function isInsideCompound(p: Pick<Project, 'openSequences'>): boolean {
  return !!p.openSequences?.length
}

export { sequenceContent, timelineDuration }

export function sequenceDuration(p: Project, id: Id): Micros {
  const s = sequenceContent(p, id)
  return s ? timelineDuration(s) : 0
}

/**
 * The project as a timeline view of sequence `id` (same media, settings and
 * other sequences; its own tracks / clips / transitions / markers; master
 * volume 1 so the parent's master applies once). For the resolver.
 */
export function sequenceView(p: Project, id: Id, opts: { unityMaster?: boolean } = {}): Project | null {
  const s = p.sequences?.[id]
  if (!s) return null
  const settings = opts.unityMaster ? { ...p.settings, masterVolume: 1 } : p.settings
  return { ...p, settings, tracks: s.tracks, clips: s.clips, transitions: s.transitions, markers: s.markers ?? [], range: null, openSequences: undefined }
}

/** Sequence ids referenced directly by compound clips of a timeline. */
function directRefs(t: Pick<TimelineContent, 'clips'>): Id[] {
  const out: Id[] = []
  for (const c of Object.values(t.clips)) if (c.type === 'compound') out.push(c.sequenceId)
  return out
}

/** Every sequence reachable from sequence `id` (including itself). */
export function reachableSequences(p: Project, id: Id, acc = new Set<Id>()): Set<Id> {
  if (acc.has(id)) return acc
  acc.add(id)
  const s = sequenceContent(p, id)
  if (s) for (const r of directRefs(s)) reachableSequences(p, r, acc)
  return acc
}

/** Nesting depth below a sequence: 1 for a sequence without compound clips. */
export function sequenceDepth(p: Project, id: Id, seen: Set<Id> = new Set()): number {
  if (seen.has(id)) return Infinity // a cycle (never valid)
  const s = sequenceContent(p, id)
  if (!s) return 1
  const next = new Set(seen).add(id)
  let d = 1
  for (const r of directRefs(s)) d = Math.max(d, 1 + sequenceDepth(p, r, next))
  return d
}

/**
 * Throws unless a compound clip referencing `sequenceId` may be placed in the
 * current top-level timeline: no cycle (the sequence must not contain any open
 * sequence) and the total nesting stays within MAX_COMPOUND_DEPTH.
 */
export function assertCanPlaceSequence(p: Project, sequenceId: Id): void {
  if (!sequenceContent(p, sequenceId)) throw new TimelineError('The compound clip’s contents are missing')
  const open = openSequenceIds(p)
  const reach = reachableSequences(p, sequenceId)
  if (open.some((o) => reach.has(o))) throw new TimelineError('A compound clip cannot contain itself')
  const depth = sequenceDepth(p, sequenceId)
  if (!Number.isFinite(depth)) throw new TimelineError('A compound clip cannot contain itself')
  if (open.length + depth > MAX_COMPOUND_DEPTH) throw new TimelineError(`Compound clips can be nested at most ${MAX_COMPOUND_DEPTH} levels deep`)
}

/** Timeline µs a compound clip may last from its in-point (the rest of its sequence). */
export function compoundMaxDuration(p: Project, c: CompoundClip): Micros {
  const total = sequenceDuration(p, c.sequenceId)
  return Math.max(MIN_CLIP_DURATION, Math.floor((total - c.sourceIn) / c.speed))
}

let counter = 0
function nextName(p: Project): string {
  const used = new Set(Object.values(p.sequences ?? {}).map((s) => s.name))
  let n = Object.keys(p.sequences ?? {}).length + 1
  while (used.has(`Compound ${n}`)) n++
  counter = n
  return `Compound ${counter}`
}

export function createCompoundClipModel(at: { trackId: Id; start: Micros }, sequence: Sequence, duration: Micros): CompoundClip {
  return {
    id: createId('clp'),
    type: 'compound',
    trackId: at.trackId,
    name: sequence.name,
    start: at.start,
    duration,
    enabled: true,
    groupId: null,
    keyframes: {},
    sequenceId: sequence.id,
    sourceIn: 0,
    speed: 1,
    reverse: false,
    visual: createVisualProps(),
    audio: createAudioProps()
  }
}

/**
 * Replace clips (any tracks) by one compound clip on the lowest of their
 * visual tracks, starting at the earliest clip's start. The clips move into a
 * new sequence (times relative to that start, same tracks, transitions
 * between them kept). Returns the compound clip's id.
 */
export function createCompound(p: Project, ids: readonly Id[], name?: string): Id {
  const clips = [...new Set(ids)].map((id) => {
    const c = p.clips[id]
    if (!c) throw new TimelineError(`Clip ${id} not found`)
    return c
  })
  if (!clips.length) throw new TimelineError('Select clips to make a compound clip')
  for (const c of clips) if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  const start = Math.min(...clips.map((c) => c.start))
  const end = Math.max(...clips.map(clipEnd))
  const moving = new Set(clips.map((c) => c.id))

  // Nesting: the new sequence holds every compound being moved.
  let innerDepth = 1
  for (const c of clips) if (c.type === 'compound') innerDepth = Math.max(innerDepth, 1 + sequenceDepth(p, c.sequenceId))
  if ((p.openSequences?.length ?? 0) + innerDepth > MAX_COMPOUND_DEPTH)
    throw new TimelineError(`Compound clips can be nested at most ${MAX_COMPOUND_DEPTH} levels deep`)

  // The sequence keeps the clips' tracks (same ids, order and settings).
  const usedTracks = new Set(clips.map((c) => c.trackId))
  const tracks: Track[] = p.tracks.filter((t) => usedTracks.has(t.id)).map((t) => ({ ...cloneModel(t), locked: false, solo: false }))
  const seqClips: Record<Id, Clip> = {}
  for (const c of clips) {
    const copy = cloneModel(c)
    copy.start = c.start - start
    // Links to clips left outside don't survive the move.
    if (copy.type === 'audio' && copy.linkedClipId && !moving.has(copy.linkedClipId)) copy.linkedClipId = null
    if ('trackingLink' in copy && copy.trackingLink && !moving.has(copy.trackingLink.sourceClipId)) copy.trackingLink = null
    seqClips[copy.id] = copy
  }
  const transitions: Record<Id, Transition> = {}
  for (const tr of Object.values(p.transitions)) {
    if (moving.has(tr.fromClipId) && moving.has(tr.toClipId)) transitions[tr.id] = cloneModel(tr)
  }
  const sequence: Sequence = { id: createId('seq'), name: name?.trim() || nextName(p), tracks, clips: seqClips, transitions, markers: [] }

  // Lowest visual track holding a selected clip (tracks[] is top-first).
  const visualTracks = p.tracks.filter((t) => usedTracks.has(t.id) && isVisualTrackKind(t.kind))
  const preferred = visualTracks.length ? visualTracks[visualTracks.length - 1] : null
  for (const c of clips) delete p.clips[c.id]
  pruneTransitions(p)
  // Clips left outside that followed a moved clip's motion track are detached by the store's post-pass.
  ;(p.sequences ??= {})[sequence.id] = sequence
  let track: Track
  if (preferred && isRangeFree(p, preferred.id, start, end - start)) track = preferred
  else if (preferred) {
    // Something else sits on that track inside the span: a new track right above it.
    track = addTrack(p, 'video', trackIndex(p, preferred.id))
  } else track = findOrCreateTrackFor(p, 'compound', start, end - start)
  const compound = createCompoundClipModel({ trackId: track.id, start }, sequence, end - start)
  p.clips[compound.id] = compound
  return compound.id
}

/** Scale clip-local keyframe times by `k`. */
function scaleKeyframes(map: KeyframeMap, k: number): KeyframeMap {
  if (k === 1) return map
  const out: KeyframeMap = {}
  for (const [path, keys] of Object.entries(map)) out[path] = keys.map((key) => ({ ...key, time: Math.round(key.time * k) }))
  return out
}

/**
 * Keep only [a, b) (timeline µs of the clip's own timeline) of a clip copy,
 * like trimming both edges. Returns false when nothing is left.
 */
function cropClip(c: Clip, a: Micros, b: Micros): boolean {
  const s = Math.max(c.start, a)
  const e = Math.min(clipEnd(c), b)
  if (e - s < MIN_CLIP_DURATION) return false
  const head = s - c.start
  const tail = clipEnd(c) - e
  if (head === 0 && tail === 0) return true
  const keepEnd = c.duration - tail
  if (isMediaClip(c) && c.speedCurve) retimeCurvedClip(c, head, keepEnd)
  else {
    if ((isMediaClip(c) && !(c.type === 'video' && c.freezeFrame)) || c.type === 'compound') {
      // Reversed media plays its span backwards: trimming the head removes source from the end.
      if (c.reverse) c.sourceIn = Math.max(0, c.sourceIn + Math.round(tail * c.speed))
      else c.sourceIn = Math.max(0, c.sourceIn + Math.round(head * c.speed))
    }
    c.duration = e - s
  }
  c.keyframes = sliceKeyframes(c.keyframes, head, keepEnd)
  if (c.type === 'text') shiftWords(c.text, head)
  if (head > 0 && 'visual' in c) c.visual.animationIn = null
  if (tail > 0 && 'visual' in c) c.visual.animationOut = null
  if (head > 0 && 'audio' in c) c.audio.fadeIn = 0
  if (tail > 0 && 'audio' in c) c.audio.fadeOut = 0
  c.start = s
  return true
}

/**
 * Replace a compound clip by the part of its sequence it shows, at the right
 * times (in-point, speed and trims honoured). Inner tracks go back to the
 * parent's tracks with the same id when free, the compound's own track for the
 * lowest visual one, else new tracks. Returns the restored clips' ids.
 */
export function breakApartCompound(p: Project, clipId: Id): Id[] {
  const c = p.clips[clipId]
  if (!c) throw new TimelineError(`Clip ${clipId} not found`)
  if (c.type !== 'compound') throw new TimelineError('Not a compound clip')
  if (getTrack(p, c.trackId)?.locked) throw new TimelineError('Track is locked')
  const seq = sequenceContent(p, c.sequenceId)
  if (!seq) throw new TimelineError('The compound clip’s contents are missing')
  const k = c.speed > 0 ? c.speed : 1
  const a = c.sourceIn
  const b = c.sourceIn + Math.round(c.duration * k)
  // Copies cropped to the window, mapped to parent time, with fresh ids.
  const idMap = new Map<Id, Id>()
  const byTrack = new Map<Id, Clip[]>()
  for (const inner of Object.values(seq.clips)) {
    const copy = cloneModel(inner)
    if (!cropClip(copy, a, b)) continue
    const newId = createId('clp')
    idMap.set(inner.id, newId)
    copy.id = newId
    copy.start = c.start + Math.round((copy.start - a) / k)
    if (k !== 1) {
      copy.duration = Math.max(MIN_CLIP_DURATION, Math.round(copy.duration / k))
      copy.keyframes = scaleKeyframes(copy.keyframes, 1 / k)
      if (isMediaClip(copy) || copy.type === 'compound') copy.speed = copy.speed * k
      if ('audio' in copy) {
        copy.audio.fadeIn = Math.round(copy.audio.fadeIn / k)
        copy.audio.fadeOut = Math.round(copy.audio.fadeOut / k)
      }
    }
    copy.groupId = null
    const list = byTrack.get(inner.trackId) ?? []
    list.push(copy)
    byTrack.set(inner.trackId, list)
  }
  delete p.clips[c.id]
  pruneTransitions(p)
  if (!byTrack.size) return []
  // Inner tracks bottom-first, so the lowest visual one takes the compound's track.
  const innerTracks = [...seq.tracks].reverse().filter((t) => byTrack.has(t.id))
  let compoundTrackUsed = false
  const out: Id[] = []
  const fits = (trackId: Id, list: Clip[]) => list.every((x) => isRangeFree(p, trackId, x.start, x.duration))
  for (const it of innerTracks) {
    const list = byTrack.get(it.id)!
    const kindOk = (t: Track | undefined): t is Track => !!t && !t.locked && list.every((x) => trackAcceptsClip(t.kind, x.type))
    let target: Track | undefined
    const own = getTrack(p, c.trackId)
    if (!compoundTrackUsed && isVisualTrackKind(it.kind) && kindOk(own) && fits(own.id, list)) {
      target = own
      compoundTrackUsed = true
    }
    if (!target) {
      const same = getTrack(p, it.id)
      if (kindOk(same) && fits(same.id, list)) target = same
    }
    if (!target) {
      // A new track: visual ones right above the compound's track, audio ones at the bottom.
      const at = isVisualTrackKind(it.kind) ? Math.max(0, trackIndex(p, c.trackId)) : p.tracks.length
      target = addTrack(p, it.kind, at)
      if (it.kind === 'audio') Object.assign(target, { voiceover: it.voiceover, volume: it.volume })
    }
    for (const x of list) {
      x.trackId = target.id
      p.clips[x.id] = x
      out.push(x.id)
    }
  }
  // Links and transitions between restored clips follow their new ids.
  for (const id of out) {
    const x = p.clips[id]
    if (x.type === 'audio' && x.linkedClipId) x.linkedClipId = idMap.get(x.linkedClipId) ?? null
    if ('trackingLink' in x && x.trackingLink) {
      const src = idMap.get(x.trackingLink.sourceClipId)
      x.trackingLink = src ? { ...x.trackingLink, sourceClipId: src } : null
    }
  }
  for (const tr of Object.values(seq.transitions)) {
    const from = idMap.get(tr.fromClipId)
    const to = idMap.get(tr.toClipId)
    if (!from || !to) continue
    const id = createId('trn')
    p.transitions[id] = { ...cloneModel(tr), id, fromClipId: from, toClipId: to, trackId: p.clips[from].trackId, duration: Math.round(tr.duration / k) }
  }
  pruneTransitions(p)
  pruneSequences(p)
  return out
}

/** Swap compound clip `clipId` (top level) open for editing. */
export function openCompound(p: Project, clipId: Id, parentPlayhead: Micros = 0): void {
  const c = p.clips[clipId]
  if (!c || c.type !== 'compound') throw new TimelineError('Not a compound clip')
  const seq = p.sequences?.[c.sequenceId]
  if (!seq) throw new TimelineError('The compound clip’s contents are missing')
  if (openSequenceIds(p).includes(seq.id)) throw new TimelineError('That compound clip is already open')
  ;(p.openSequences ??= []).push({
    sequenceId: seq.id,
    clipId,
    parentPlayhead,
    parent: { tracks: p.tracks, clips: p.clips, transitions: p.transitions, markers: p.markers, range: p.range ?? null }
  })
  p.tracks = seq.tracks
  p.clips = seq.clips
  p.transitions = seq.transitions
  p.markers = seq.markers ?? []
  p.range = null
  if (!p.tracks.some((t) => t.kind === 'video')) p.tracks.push({ id: createId('trk'), kind: 'video', name: 'Video 1', locked: false, hidden: false, muted: false, solo: false, volume: 1 })
}

/**
 * Close the innermost open compound: store its timeline back in its sequence
 * and restore the parent's. Returns the compound clip id and parent playhead.
 */
export function closeCompound(p: Project): { clipId: Id; parentPlayhead: Micros } | null {
  const frames = p.openSequences
  if (!frames?.length) return null
  const f = frames.pop()!
  const seqs = (p.sequences ??= {})
  const old = seqs[f.sequenceId]
  seqs[f.sequenceId] = { id: f.sequenceId, name: old?.name ?? 'Compound', tracks: p.tracks, clips: p.clips, transitions: p.transitions, markers: p.markers }
  p.tracks = f.parent.tracks
  p.clips = f.parent.clips
  p.transitions = f.parent.transitions
  p.markers = f.parent.markers
  p.range = f.parent.range
  if (!frames.length) delete p.openSequences
  return { clipId: f.clipId, parentPlayhead: f.parentPlayhead }
}

/**
 * The project with every open compound closed (the canonical form) and
 * sequences no compound clip uses any more dropped. Pure, structurally
 * shared; returns `p` itself when there is nothing to change. Saves,
 * exports and templates use this.
 */
export function rootView(p: Project): Project {
  const frames = p.openSequences
  let out: Project = p
  if (frames?.length) {
    let tl: TimelineContent & { range: Project['range'] } = { tracks: p.tracks, clips: p.clips, transitions: p.transitions, markers: p.markers, range: p.range ?? null }
    const sequences = { ...(p.sequences ?? {}) }
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i]
      sequences[f.sequenceId] = { id: f.sequenceId, name: sequences[f.sequenceId]?.name ?? 'Compound', tracks: tl.tracks, clips: tl.clips, transitions: tl.transitions, markers: tl.markers }
      tl = f.parent
    }
    const { openSequences: _drop, ...rest } = p
    out = { ...rest, tracks: tl.tracks, clips: tl.clips, transitions: tl.transitions, markers: tl.markers, range: tl.range, sequences } as Project
  } else if (p.openSequences !== undefined) {
    const { openSequences: _drop, ...rest } = p
    out = rest as Project
  }
  if (!out.sequences) return out
  // Drop sequences nothing reaches (e.g. after deleting a compound clip; undo history keeps them in memory).
  const used = new Set<Id>()
  const stack = directRefs(out)
  while (stack.length) {
    const id = stack.pop()!
    if (used.has(id)) continue
    used.add(id)
    const s = out.sequences[id]
    if (s) stack.push(...directRefs(s))
  }
  const ids = Object.keys(out.sequences)
  if (ids.every((id) => used.has(id))) return out
  const kept: Record<Id, Sequence> = {}
  for (const id of ids) if (used.has(id)) kept[id] = out.sequences[id]
  return { ...out, sequences: kept }
}

/** Every timeline in the project: the top level, stashed parents and stored sequences (open ones only once). */
export function allTimelines(p: Project): TimelineContent[] {
  const out: TimelineContent[] = [p]
  const open = new Set(openSequenceIds(p))
  for (const f of p.openSequences ?? []) out.push({ ...f.parent })
  for (const s of Object.values(p.sequences ?? {})) if (!open.has(s.id)) out.push(s)
  return out
}

/** Remove sequences no compound clip can reach any more (from any timeline level). */
export function pruneSequences(p: Project): void {
  if (!p.sequences) return
  // Open sequences are kept; their current content is the top level or a stashed parent (both roots).
  const keep = new Set<Id>(openSequenceIds(p))
  const roots: Pick<TimelineContent, 'clips'>[] = [p, ...(p.openSequences ?? []).map((f) => f.parent)]
  const stack = roots.flatMap(directRefs)
  while (stack.length) {
    const id = stack.pop()!
    if (keep.has(id)) continue
    keep.add(id)
    const s = p.sequences[id]
    if (s) stack.push(...directRefs(s))
  }
  for (const id of Object.keys(p.sequences)) if (!keep.has(id)) delete p.sequences[id]
}

/** All sequences a set of clips needs (for the clipboard), keyed by id. */
export function sequencesFor(p: Project, clips: readonly Clip[]): Record<Id, Sequence> {
  const out: Record<Id, Sequence> = {}
  for (const c of clips) {
    if (c.type !== 'compound') continue
    for (const id of reachableSequences(p, c.sequenceId)) {
      const s = sequenceContent(p, id)
      if (s && !out[id]) out[id] = { id, name: p.sequences?.[id]?.name ?? 'Compound', tracks: s.tracks, clips: s.clips, transitions: s.transitions, markers: s.markers ?? [] }
    }
  }
  return out
}

/** Copy clipboard sequences the project doesn't have yet (paste into another project). */
export function importSequences(p: Project, seqs: Record<Id, Sequence> | undefined): void {
  if (!seqs) return
  for (const [id, s] of Object.entries(seqs)) {
    if (sequenceContent(p, id)) continue
    for (const c of Object.values(s.clips)) if ('mediaId' in c && !p.media[c.mediaId]) throw new TimelineError('Pasted compound clip references missing media')
    ;(p.sequences ??= {})[id] = cloneModel(s)
  }
}
