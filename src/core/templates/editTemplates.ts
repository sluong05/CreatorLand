/**
 * Edit templates (CapCut-style): save a finished edit, or part of one (an
 * intro, an outro, a caption/overlay package), and reuse it in any project by
 * dropping new clips into its placeholders.
 *
 * A template is a small self-contained Project ("mini project") holding only
 * the saved tracks, clips (shifted so the template starts at 0), transitions,
 * markers and the media those clips use, plus the list of placeholder clips
 * ("slots"). Everything else (text, shapes, adjustment layers, effects,
 * filters, masks, keyframes, speed ramps, transitions, kept music) comes back
 * exactly as it was saved.
 *
 * Applying a template inserts copies of its clips at a time in the current
 * project, on matching tracks (new tracks are created when needed, keeping the
 * template's layering), optionally pushing later clips right first (ripple).
 * Each slot is then pointed at the footage the user picked
 * (`replaceClipMedia`), keeping its length, look and animation. Unfilled slots
 * keep the sample footage the template was saved with, so the template can be
 * filled later with "Replace clip".
 */
import { createProject } from '../model/factories'
import { cloneModel, createId } from '../model/ids'
import { migrateProject } from '../model/migrations'
import { clipEnd, getTrack, isMediaClip, isRangeFree, isVisualTrackKind, projectDuration, trackAcceptsClip, trackIndex } from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, Id, MediaAsset, Project, Track } from '../model/types'
import { validateProject } from '../model/validate'
import { TimelineError, addTrack, pruneTransitions } from '../timeline/operations'
import { insertPointFor, mainTrack } from '../timeline/rippleInsert'
import { assertCanPlaceSequence, sequencesFor } from '../timeline/compound'
import { canReplaceWith, replaceClipMedia } from '../timeline/replaceMedia'
import { setTextContent } from '../text/words'

export const EDIT_TEMPLATE_FORMAT = 'creatorland-edit-template'
export const EDIT_TEMPLATE_VERSION = 1

/** What the template is for; decides where it goes by default. */
export type EditTemplateKind = 'intro' | 'outro' | 'edit' | 'overlay'

export const EDIT_TEMPLATE_KINDS: { id: EditTemplateKind; label: string; hint: string }[] = [
  { id: 'intro', label: 'Intro', hint: 'Goes at the start; pushes the video right' },
  { id: 'outro', label: 'Outro', hint: 'Goes after the end of the video' },
  { id: 'edit', label: 'Edit', hint: 'Goes at the playhead; pushes later clips right' },
  { id: 'overlay', label: 'Overlay', hint: 'Goes on top at the playhead (captions, titles, lower thirds)' }
]

export interface EditTemplate {
  format: typeof EDIT_TEMPLATE_FORMAT
  version: number
  id: string
  name: string
  kind: EditTemplateKind
  createdAt: string
  /** Mini project: template tracks (top first), clips starting at 0, media, transitions, markers. */
  project: Project
  /** Clip ids in `project` that are placeholders to fill with new footage. */
  slots: Id[]
  /**
   * Text clips whose words are asked for in "Use template" (TP-007). Absent
   * (older templates) = every text clip that isn't a subtitle.
   */
  textSlots?: Id[]
  /** Position in the user's list (TP-005 reorder); lower first. Absent = by date. */
  order?: number
}

export interface TemplateTextField {
  clipId: Id
  /** 1-based, in time order. */
  index: number
  label: string
  /** The template's own words (the default). */
  text: string
  offset: Micros
}

export interface TemplateSlot {
  clipId: Id
  /** 1-based fill order (by start time, then top to bottom). */
  index: number
  label: string
  /** 'visual' slots take videos or photos, 'audio' slots take anything with sound. */
  accepts: 'visual' | 'audio'
  /** Clip length on the timeline (µs). */
  duration: Micros
  /** Source footage a video needs to fill the slot without shortening (duration × speed). */
  needs: Micros
  /** Start within the template (µs). */
  offset: Micros
  sampleMediaId: Id
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export interface SaveTemplateOptions {
  name: string
  kind?: EditTemplateKind
  /** Media clips to turn into placeholders. Default: every video and photo clip (see `defaultSlotIds`). */
  slots?: readonly Id[]
}

/** The clips a template saves: the selection plus group members, or everything when nothing is selected. */
export function templateClipIds(p: Project, selection: readonly Id[]): Id[] {
  const base = selection.length ? selection.filter((id) => p.clips[id]) : Object.keys(p.clips)
  const groups = new Set(base.map((id) => p.clips[id].groupId).filter(Boolean))
  const out = new Set(base)
  for (const c of Object.values(p.clips)) if (c.groupId && groups.has(c.groupId)) out.add(c.id)
  return [...out]
}

/** Placeholders by default: every video and photo clip (music and sound effects stay). */
export function defaultSlotIds(p: Project, ids: readonly Id[]): Id[] {
  return ids.filter((id) => {
    const c = p.clips[id]
    return c && (c.type === 'video' || c.type === 'image')
  })
}

/** Build a template from clips of `p` (all clips when `ids` is empty). Throws TimelineError. */
/** A media asset as a template carries it: no bin and no star (both belong to the user's project). */
function templateMedia(m: MediaAsset): MediaAsset {
  const copy: MediaAsset = { ...cloneModel(m), folderId: null }
  delete copy.favorite
  return copy
}

export function createEditTemplate(p: Project, ids: readonly Id[], opts: SaveTemplateOptions): EditTemplate {
  const chosen = templateClipIds(p, ids)
  if (!chosen.length) throw new TimelineError('There is nothing on the timeline to save')
  const slotSet = new Set((opts.slots ?? defaultSlotIds(p, chosen)).filter((id) => chosen.includes(id) && !!p.clips[id] && 'mediaId' in p.clips[id]))
  const keep = new Set(chosen)
  // Kept video: bring its separated sound along. Placeholder video: its old sound is dropped.
  for (const c of Object.values(p.clips)) {
    if (c.type !== 'audio' || !c.linkedClipId) continue
    if (slotSet.has(c.linkedClipId)) keep.delete(c.id)
    else if (keep.has(c.linkedClipId)) keep.add(c.id)
  }
  const clips = [...keep].map((id) => p.clips[id])
  const t0 = Math.min(...clips.map((c) => c.start))
  const t1 = Math.max(...clips.map(clipEnd))

  const mini = createProject(opts.name, cloneModel(p.settings))
  mini.tracks = []
  const usedTracks = [...new Set(clips.map((c) => c.trackId))].sort((a, b) => trackIndex(p, a) - trackIndex(p, b))
  for (const tid of usedTracks) {
    const t = getTrack(p, tid)!
    mini.tracks.push({ ...cloneModel(t), locked: false, hidden: false, muted: false, solo: false })
  }
  for (const c of clips) {
    const copy = cloneModel(c) as Clip
    copy.start = c.start - t0
    if (copy.trackingLink && !keep.has(copy.trackingLink.sourceClipId)) copy.trackingLink = null
    if (copy.type === 'audio' && copy.linkedClipId && !keep.has(copy.linkedClipId)) copy.linkedClipId = null
    if (copy.type === 'video') {
      if (copy.multicam) copy.multicam = null
      if (slotSet.has(copy.id)) {
        // Sample footage plays its own sound; tracking/stabilizing belongs to the old file.
        copy.audioDetached = !p.media[copy.mediaId]?.hasAudio
        copy.tracking = null
        copy.ballTrack = null
        copy.followCam = null
        copy.stabilization = null
      }
    }
    mini.clips[copy.id] = copy
    if ('mediaId' in copy && p.media[copy.mediaId]) mini.media[copy.mediaId] = templateMedia(p.media[copy.mediaId])
  }
  // Compound clips bring their nested sequences (and the media used inside them).
  const seqs = sequencesFor(p, clips)
  if (Object.keys(seqs).length) {
    mini.sequences = cloneModel(seqs)
    for (const sq of Object.values(seqs))
      for (const c of Object.values(sq.clips)) if ('mediaId' in c && p.media[c.mediaId]) mini.media[c.mediaId] = templateMedia(p.media[c.mediaId])
  }
  for (const tr of Object.values(p.transitions)) if (keep.has(tr.fromClipId) && keep.has(tr.toClipId)) mini.transitions[tr.id] = cloneModel(tr)
  mini.markers = p.markers.filter((m) => m.time >= t0 && m.time <= t1).map((m) => ({ ...cloneModel(m), time: m.time - t0 }))
  pruneTransitions(mini)
  const problems = validateProject(mini)
  if (problems.length) throw new TimelineError(`Could not save the template (${problems[0]})`)
  return {
    format: EDIT_TEMPLATE_FORMAT,
    version: EDIT_TEMPLATE_VERSION,
    id: createId('etp'),
    name: opts.name.trim().slice(0, 120) || 'My template',
    kind: opts.kind ?? 'edit',
    createdAt: new Date().toISOString(),
    project: mini,
    slots: [...slotSet].filter((id) => mini.clips[id]),
    textSlots: defaultTextSlots(mini)
  }
}

/** Text clips on non-subtitle tracks: the editable text fields of a template (TP-007). */
export function defaultTextSlots(p: Project): Id[] {
  return Object.values(p.clips)
    .filter((c) => c.type === 'text' && !getTrack(p, c.trackId)?.subtitles)
    .map((c) => c.id)
}

/** Editable text fields in time order (TP-007). */
export function templateTextFields(t: EditTemplate): TemplateTextField[] {
  const p = t.project
  const ids = t.textSlots ?? defaultTextSlots(p)
  const clips = ids.map((id) => p.clips[id]).filter((c): c is Extract<Clip, { type: 'text' }> => c?.type === 'text')
  clips.sort((a, b) => a.start - b.start || trackIndex(p, a.trackId) - trackIndex(p, b.trackId))
  return clips.map((c, i) => ({ clipId: c.id, index: i + 1, label: clips.length === 1 ? 'Title' : `Text ${i + 1}`, text: c.text.content, offset: c.start }))
}

/** A copy with a new id and name (TP-005 duplicate). */
export function duplicateEditTemplate(t: EditTemplate, name?: string): EditTemplate {
  const copy = cloneModel(t)
  copy.id = createId('etp')
  copy.name = (name ?? `${t.name} copy`).slice(0, 120)
  copy.createdAt = new Date().toISOString()
  delete copy.order
  return copy
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export function templateDurationOf(t: EditTemplate): Micros {
  return projectDuration(t.project)
}

/** The placeholders in fill order. */
export function templateSlots(t: EditTemplate): TemplateSlot[] {
  const p = t.project
  const clips = t.slots.map((id) => p.clips[id]).filter((c): c is Clip => !!c && 'mediaId' in c)
  clips.sort((a, b) => a.start - b.start || trackIndex(p, a.trackId) - trackIndex(p, b.trackId))
  return clips.map((c, i) => ({
    clipId: c.id,
    index: i + 1,
    label: `Clip ${i + 1}`,
    accepts: c.type === 'audio' ? 'audio' : 'visual',
    duration: c.duration,
    needs: isMediaClip(c) && !(c.type === 'video' && c.freezeFrame) ? Math.round(c.duration * c.speed) : 0,
    offset: c.start,
    sampleMediaId: (c as { mediaId: Id }).mediaId
  }))
}

/** Can `media` go into `slot`? */
export function slotAccepts(slot: Pick<TemplateSlot, 'accepts'>, media: MediaAsset): boolean {
  return slot.accepts === 'audio' ? media.hasAudio : media.kind === 'image' || (media.kind === 'video' && media.hasVideo)
}

/** Fill slots in order with `media` (e.g. the clips selected in the library), skipping ones that don't fit. */
export function autoFill(slots: readonly TemplateSlot[], media: readonly MediaAsset[]): Record<Id, Id> {
  const out: Record<Id, Id> = {}
  const queue = [...media]
  for (const s of slots) {
    const i = queue.findIndex((m) => slotAccepts(s, m))
    if (i < 0) continue
    out[s.clipId] = queue[i].id
    queue.splice(i, 1)
  }
  return out
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/** Validate a template read from disk; null if it is unusable. */
export function parseEditTemplate(raw: unknown): EditTemplate | null {
  if (!isObj(raw) || raw.format !== EDIT_TEMPLATE_FORMAT || typeof raw.name !== 'string') return null
  if (typeof raw.version === 'number' && raw.version > EDIT_TEMPLATE_VERSION) return null
  let project: Project
  try {
    project = migrateProject(cloneModel(raw.project))
  } catch {
    return null
  }
  if (!isObj(project.clips) || !Array.isArray(project.tracks) || !isObj(project.media) || !isObj(project.transitions)) return null
  if (!Array.isArray(project.markers)) project.markers = []
  if (!Object.keys(project.clips).length || validateProject(project).length) return null
  for (const m of Object.values(project.media)) if (!m || typeof m.path !== 'string' || !m.path.startsWith('/')) return null
  const kind = EDIT_TEMPLATE_KINDS.some((k) => k.id === raw.kind) ? (raw.kind as EditTemplateKind) : 'edit'
  const slots = Array.isArray(raw.slots) ? raw.slots.filter((id): id is string => typeof id === 'string' && !!project.clips[id] && 'mediaId' in project.clips[id]) : []
  const textSlots = Array.isArray(raw.textSlots) ? raw.textSlots.filter((id): id is string => typeof id === 'string' && project.clips[id]?.type === 'text') : null
  const order = typeof raw.order === 'number' && Number.isFinite(raw.order) ? Math.max(0, Math.round(raw.order)) : null
  return {
    format: EDIT_TEMPLATE_FORMAT,
    version: EDIT_TEMPLATE_VERSION,
    id: typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : createId('etp'),
    name: raw.name.slice(0, 120) || 'Template',
    kind,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
    project,
    slots: [...new Set(slots)],
    ...(textSlots ? { textSlots: [...new Set(textSlots)] } : {}),
    ...(order !== null ? { order } : {})
  }
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

export interface ApplyTemplateOptions {
  /** Where the template starts (µs). */
  at: Micros
  /** Push everything at or after `at` right by the template's length first. */
  ripple: boolean
  /** Slot clip id (template) → project media id to put in it. */
  fills?: Record<Id, Id>
  /** Text field clip id (template) → the words to show (TP-007). Empty / absent keeps the template's text. */
  texts?: Record<Id, string>
}

export interface ApplyTemplateResult {
  /** New clip ids in the project. */
  clipIds: Id[]
  /** Where the template actually went (a ripple insert snaps to a clip edge). */
  at: Micros
  length: Micros
  /** Template slot clip id → new project clip id. */
  slotClips: Record<Id, Id>
  warnings: string[]
}

/** Where a template of this kind goes by default, and whether it pushes later clips. */
export function defaultPlacement(kind: EditTemplateKind, p: Project, playhead: Micros): { at: Micros; ripple: boolean } {
  if (kind === 'intro') return { at: 0, ripple: true }
  if (kind === 'outro') return { at: projectDuration(p), ripple: false }
  if (kind === 'overlay') return { at: playhead, ripple: false }
  return { at: playhead, ripple: true }
}

function rowFits(p: Project, t: Track, items: readonly Clip[], at: Micros, tplTrack: Track): boolean {
  if (t.locked) return false
  if (t.kind === 'audio' ? !!t.voiceover !== !!tplTrack.voiceover : !!t.subtitles !== !!tplTrack.subtitles) return false
  return items.every((c) => trackAcceptsClip(t.kind, c.type) && isRangeFree(p, t.id, at + c.start, c.duration))
}

function newTrackLike(p: Project, tpl: Track, index?: number): Track {
  const t = addTrack(p, tpl.kind, index)
  if (tpl.adjustment) t.adjustment = true
  if (tpl.subtitles) t.subtitles = true
  if (tpl.voiceover) t.voiceover = true
  t.volume = tpl.volume
  if (tpl.name && !p.tracks.some((o) => o !== t && o.name === tpl.name)) t.name = tpl.name
  return t
}

/**
 * Insert `tpl` into `p` (mutates; run inside editorStore.apply). Media the
 * template needs is added to `p.media` (reusing assets with the same file).
 */
export function applyEditTemplate(p: Project, tpl: EditTemplate, opts: ApplyTemplateOptions): ApplyTemplateResult {
  const src = tpl.project
  const length = projectDuration(src)
  if (!length) throw new TimelineError('Template is empty')
  const warnings: string[] = []
  const fills = opts.fills ?? {}
  for (const [slotId, mediaId] of Object.entries(fills)) {
    if (!tpl.slots.includes(slotId)) throw new TimelineError('Unknown template placeholder')
    if (!p.media[mediaId]) throw new TimelineError('That media is not in the project')
    if (!canReplaceWith(src.clips[slotId], p.media[mediaId])) throw new TimelineError(`“${p.media[mediaId].name}” can't go in that placeholder`)
  }

  // 1. Make room.
  let at = Math.max(0, Math.round(opts.at))
  if (opts.ripple) {
    const main = mainTrack(p)
    if (main && !main.locked) at = insertPointFor(p, main.id, at)
    for (const c of Object.values(p.clips)) if (c.start >= at && !getTrack(p, c.trackId)?.locked) c.start += length
    for (const m of p.markers) if (m.time >= at) m.time += length
  }

  // 2. Media: reuse the project's asset for the same file, else add the template's.
  const mediaMap = new Map<Id, Id>()
  const addedMedia = new Set<Id>()
  for (const m of Object.values(src.media)) {
    const same = Object.values(p.media).find((o) => o.path === m.path)
    if (same) {
      mediaMap.set(m.id, same.id)
      continue
    }
    const id = p.media[m.id] ? createId('med') : m.id
    p.media[id] = { ...templateMedia(m), id }
    mediaMap.set(m.id, id)
    addedMedia.add(id)
  }

  // 3. Tracks: template rows bottom-up keep their layering; reuse free tracks, else add new ones.
  const rowTrack = new Map<Id, Id>()
  const byRow = (tid: Id) => Object.values(src.clips).filter((c) => c.trackId === tid)
  const visualRows = src.tracks.filter((t) => isVisualTrackKind(t.kind)).reverse()
  if (visualRows.length) {
    let ceiling = -1
    if (!opts.ripple) p.tracks.forEach((t, i) => void (ceiling < 0 && isVisualTrackKind(t.kind) && !t.hidden && !isRangeFree(p, t.id, at, length) && (ceiling = i)))
    if (ceiling < 0) ceiling = p.tracks.reduce((last, t, i) => (isVisualTrackKind(t.kind) ? i + 1 : last), 0)
    for (const row of visualRows) {
      const items = byRow(row.id)
      let idx = -1
      for (let i = ceiling - 1; i >= 0; i--) {
        if (isVisualTrackKind(p.tracks[i].kind) && rowFits(p, p.tracks[i], items, at, row)) {
          idx = i
          break
        }
      }
      if (idx < 0) {
        newTrackLike(p, row, ceiling)
        idx = ceiling
      }
      rowTrack.set(row.id, p.tracks[idx].id)
      ceiling = idx
    }
  }
  const usedAudio = new Set<Id>()
  for (const row of src.tracks.filter((t) => t.kind === 'audio')) {
    const items = byRow(row.id)
    let t = p.tracks.find((o) => o.kind === 'audio' && !usedAudio.has(o.id) && rowFits(p, o, items, at, row))
    if (!t) t = newTrackLike(p, row)
    usedAudio.add(t.id)
    rowTrack.set(row.id, t.id)
  }

  // 3b. Nested sequences of compound clips: fresh ids (independent of any already in the project), media remapped.
  const seqMap = new Map<Id, Id>(Object.keys(src.sequences ?? {}).map((id) => [id, createId('seq')]))
  for (const [oldId, sq] of Object.entries(src.sequences ?? {})) {
    const copy = cloneModel(sq)
    copy.id = seqMap.get(oldId)!
    for (const c of Object.values(copy.clips)) {
      if ('mediaId' in c) c.mediaId = mediaMap.get(c.mediaId) ?? c.mediaId
      if (c.type === 'compound') c.sequenceId = seqMap.get(c.sequenceId) ?? c.sequenceId
    }
    ;(p.sequences ??= {})[copy.id] = copy
  }

  // 4. Clips (new ids; groups, links and tracking stay inside the template).
  const idMap = new Map<Id, Id>(Object.keys(src.clips).map((id) => [id, createId('clp')]))
  const groupMap = new Map<Id, Id>()
  for (const c of Object.values(src.clips)) {
    const copy = cloneModel(c) as Clip
    copy.id = idMap.get(c.id)!
    copy.trackId = rowTrack.get(c.trackId)!
    copy.start = at + c.start
    if (copy.groupId) {
      if (!groupMap.has(copy.groupId)) groupMap.set(copy.groupId, createId('grp'))
      copy.groupId = groupMap.get(copy.groupId)!
    }
    if ('mediaId' in copy) copy.mediaId = mediaMap.get(copy.mediaId) ?? copy.mediaId
    if (copy.type === 'compound') {
      copy.sequenceId = seqMap.get(copy.sequenceId) ?? copy.sequenceId
      assertCanPlaceSequence(p, copy.sequenceId)
    }
    if (copy.type === 'audio' && copy.linkedClipId) copy.linkedClipId = idMap.get(copy.linkedClipId) ?? null
    if (copy.trackingLink) copy.trackingLink = idMap.has(copy.trackingLink.sourceClipId) ? { ...copy.trackingLink, sourceClipId: idMap.get(copy.trackingLink.sourceClipId)! } : null
    if (!isRangeFree(p, copy.trackId, copy.start, copy.duration)) throw new TimelineError('Could not make room for the template there')
    p.clips[copy.id] = copy
  }
  for (const tr of Object.values(src.transitions)) {
    const id = createId('trn')
    p.transitions[id] = { ...cloneModel(tr), id, trackId: rowTrack.get(tr.trackId)!, fromClipId: idMap.get(tr.fromClipId)!, toClipId: idMap.get(tr.toClipId)! }
  }
  for (const m of src.markers) p.markers.push({ ...cloneModel(m), id: createId('mrk'), time: at + m.time })
  p.markers.sort((a, b) => a.time - b.time)

  // 5. Fill the placeholders.
  const slotClips: Record<Id, Id> = {}
  for (const s of tpl.slots) slotClips[s] = idMap.get(s)!
  for (const slot of templateSlots(tpl)) {
    const mediaId = fills[slot.clipId]
    if (!mediaId) continue
    const r = replaceClipMedia(p, slotClips[slot.clipId], mediaId)
    if (r.warning) warnings.push(`${slot.label}: ${r.warning}`)
  }
  // 6. Text fields (TP-007): the words typed in "Use template".
  const fields = new Set(templateTextFields(tpl).map((f) => f.clipId))
  for (const [tplId, text] of Object.entries(opts.texts ?? {})) {
    if (!fields.has(tplId)) throw new TimelineError('Unknown template text field')
    const c = p.clips[idMap.get(tplId) ?? '']
    if (c?.type === 'text' && typeof text === 'string' && text.trim()) setTextContent(c, text.slice(0, 2000))
  }
  // Sample footage that every placeholder replaced isn't needed in the library.
  for (const id of addedMedia) if (!Object.values(p.clips).some((c) => 'mediaId' in c && c.mediaId === id)) delete p.media[id]
  pruneTransitions(p)
  return { clipIds: [...idMap.values()].filter((id) => p.clips[id]), at, length, slotClips, warnings }
}
