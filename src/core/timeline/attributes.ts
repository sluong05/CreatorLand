/**
 * Attribute groups: the ONE definition of which clip fields form "Adjust",
 * "Filter", "Effects", "Animation", "Mask", "Transform", "Speed", "Audio",
 * "Text style" and so on. Copy / paste attributes, "Apply to all", multi-clip
 * editing and saved presets all go through this module so they agree on what a
 * group contains.
 *
 * A group is a list of clip field paths (whole sub-objects are copied, so a
 * field added later inside e.g. `visual.adjustments` travels with its group
 * automatically) plus the keyframe path prefixes that animate those fields.
 *
 * Keyframe times are clip-local (µs from the clip start), so copying them keeps
 * their timing relative to the clip start. Keys beyond the target's length are
 * clamped: they are dropped and a key holding the value at the target's end is
 * inserted (`sliceKeyframes`), so the visible animation up to that point is
 * unchanged.
 *
 * Pure functions on plain objects / immer drafts; edits go through
 * `editorStore.apply` like every other operation.
 */
import { setAnimatable } from '../composition/canvasEdit'
import { cloneModel, createId } from '../model/ids'
import { evaluateProperty, sliceKeyframes } from '../model/keyframes'
import { clipsOnTrack, getTrack, isMediaClip } from '../model/queries'
import type { Micros } from '../model/time'
import type { Clip, ClipType, Id, Keyframe, KeyframeMap, Project } from '../model/types'
import { setSpeedCurve } from '../speed/speedOps'
import { isBlurRegion } from './blurRegion'
import { setClipSpeed, TimelineError } from './operations'

export type AttributeGroupId =
  | 'transform'
  | 'blend'
  | 'style'
  | 'adjust'
  | 'filter'
  | 'effects'
  | 'animation'
  | 'mask'
  | 'chromaKey'
  | 'speed'
  | 'audio'
  | 'textStyle'

export interface AttributeGroupDef {
  id: AttributeGroupId
  label: string
  /** Clip types that carry this group. */
  clipTypes: readonly ClipType[]
  /** Clip field paths (dot separated) copied as whole values. */
  fields: readonly string[]
  /** Keyframe paths that belong to the group: a path matches if it equals or starts with `prefix + '.'`. */
  keyframePrefixes: readonly string[]
}

const VIS_MEDIA = ['video', 'image'] as const

/** In display / dialog order. */
export const ATTRIBUTE_GROUPS: readonly AttributeGroupDef[] = [
  { id: 'transform', label: 'Position, size & crop', clipTypes: ['video', 'image', 'text', 'shape'], fields: ['visual.fit', 'visual.transform', 'visual.crop'], keyframePrefixes: ['visual.transform', 'visual.crop'] },
  { id: 'blend', label: 'Opacity & blend', clipTypes: ['video', 'image', 'text', 'shape', 'adjustment'], fields: ['visual.opacity', 'visual.blendMode'], keyframePrefixes: ['visual.opacity'] },
  { id: 'style', label: 'Corners, border & shadow', clipTypes: ['video', 'image', 'shape'], fields: ['visual.cornerRadius', 'visual.backgroundColor', 'visual.border', 'visual.shadow'], keyframePrefixes: [] },
  { id: 'adjust', label: 'Adjust & colour', clipTypes: [...VIS_MEDIA, 'adjustment'], fields: ['visual.adjustments', 'visual.color', 'visual.adjustMix', 'visual.lookOrder'], keyframePrefixes: ['visual.adjustments', 'visual.color'] },
  { id: 'filter', label: 'Filter', clipTypes: ['video', 'image', 'text', 'shape', 'adjustment'], fields: ['visual.filter'], keyframePrefixes: ['visual.filter'] },
  { id: 'effects', label: 'Effects', clipTypes: ['video', 'image', 'text', 'shape', 'adjustment'], fields: ['visual.effects', 'visual.motionBlur'], keyframePrefixes: ['visual.effects'] },
  { id: 'animation', label: 'Animation', clipTypes: ['video', 'image', 'text', 'shape'], fields: ['visual.animationIn', 'visual.animationOut', 'visual.animationLoop'], keyframePrefixes: [] },
  { id: 'mask', label: 'Mask', clipTypes: ['video', 'image', 'shape', 'adjustment'], fields: ['visual.mask', 'visual.masks', 'visual.trackMatte'], keyframePrefixes: ['visual.mask', 'visual.masks'] },
  { id: 'chromaKey', label: 'Chroma key', clipTypes: VIS_MEDIA, fields: ['visual.chromaKey', 'visual.lumaKey'], keyframePrefixes: ['visual.chromaKey', 'visual.lumaKey'] },
  { id: 'speed', label: 'Speed', clipTypes: ['video', 'audio'], fields: ['speed', 'speedCurve'], keyframePrefixes: [] },
  { id: 'audio', label: 'Audio', clipTypes: ['video', 'audio'], fields: ['audio'], keyframePrefixes: ['audio'] },
  { id: 'textStyle', label: 'Text style', clipTypes: ['text'], fields: ['text'], keyframePrefixes: ['text'] }
]

const BY_ID = new Map(ATTRIBUTE_GROUPS.map((g) => [g.id, g]))

export function attributeGroup(id: AttributeGroupId): AttributeGroupDef {
  const g = BY_ID.get(id)
  if (!g) throw new TimelineError(`Unknown attribute group: ${id}`)
  return g
}

/** Text fields that are content, not style: never copied by "Text style". */
const TEXT_CONTENT_FIELDS = ['content', 'words'] as const

/** The groups a clip carries (what can be copied from it / pasted onto it). */
export function clipAttributeGroups(c: Clip): AttributeGroupId[] {
  // Blur regions are defined by their mask + one effect; only the region (mask) and mix travel.
  if (isBlurRegion(c)) return ['blend', 'mask']
  const out: AttributeGroupId[] = []
  for (const g of ATTRIBUTE_GROUPS) {
    if (!g.clipTypes.includes(c.type)) continue
    if (g.id === 'speed' && c.type === 'video' && c.freezeFrame) continue
    out.push(g.id)
  }
  return out
}

export function clipHasGroup(c: Clip, id: AttributeGroupId): boolean {
  return clipAttributeGroups(c).includes(id)
}

/** Does keyframe path `path` belong to the group? */
export function keyframePathInGroup(g: AttributeGroupDef, path: string): boolean {
  return g.keyframePrefixes.some((pre) => path === pre || path.startsWith(`${pre}.`))
}

/** Copied values of one group. JSON-serializable. */
export interface AttributeGroupData {
  /** Field path → deep-copied value. Paths missing on the source are listed in `absent`. */
  values: Record<string, unknown>
  /** Optional fields the source does not have (pasting removes them from the target too). */
  absent: string[]
  /** Clip-local keyframes of the group's paths. */
  keyframes: KeyframeMap
}

/** An attribute clipboard: the groups of one clip. */
export interface AttributeSnapshot {
  sourceClipId: Id
  sourceType: ClipType
  sourceName: string
  sourceDuration: Micros
  groups: Partial<Record<AttributeGroupId, AttributeGroupData>>
}

function getField(obj: unknown, path: string): unknown {
  let cur: unknown = obj
  for (const k of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[k]
  }
  return cur
}

function setField(obj: unknown, path: string, value: unknown): void {
  const keys = path.split('.')
  let cur = obj as Record<string, unknown>
  for (const k of keys.slice(0, -1)) {
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {}
    cur = cur[k] as Record<string, unknown>
  }
  const last = keys[keys.length - 1]
  if (value === undefined) delete cur[last]
  else cur[last] = value
}

/** Copy one group from a clip, or null when the clip does not carry it. */
export function extractGroup(c: Clip, id: AttributeGroupId): AttributeGroupData | null {
  if (!clipHasGroup(c, id)) return null
  const g = attributeGroup(id)
  const values: Record<string, unknown> = {}
  const absent: string[] = []
  for (const f of g.fields) {
    const v = getField(c, f)
    if (v === undefined) absent.push(f)
    else values[f] = cloneModel(v)
  }
  if (id === 'textStyle' && values.text) {
    const t = values.text as Record<string, unknown>
    for (const k of TEXT_CONTENT_FIELDS) delete t[k]
  }
  const keyframes: KeyframeMap = {}
  for (const [path, keys] of Object.entries(c.keyframes)) if (keys.length && keyframePathInGroup(g, path)) keyframes[path] = cloneModel(keys)
  return { values, absent, keyframes }
}

/** Copy the given groups (default: every group the clip carries). */
export function extractAttributes(c: Clip, groups: readonly AttributeGroupId[] = clipAttributeGroups(c)): AttributeSnapshot {
  const out: AttributeSnapshot = { sourceClipId: c.id, sourceType: c.type, sourceName: c.name, sourceDuration: c.duration, groups: {} }
  for (const id of groups) {
    const d = extractGroup(c, id)
    if (d) out.groups[id] = d
  }
  return out
}

/** Groups present in a snapshot that the target clip can take. */
export function compatibleGroups(snapshot: AttributeSnapshot, target: Clip): AttributeGroupId[] {
  const own = clipAttributeGroups(target)
  return ATTRIBUTE_GROUPS.map((g) => g.id).filter((id) => snapshot.groups[id] && own.includes(id))
}

/** Keys of one path copied onto a clip of length `duration` (new ids; keys past the end clamped). */
function fitKeys(path: string, keys: readonly Keyframe[], duration: Micros): Keyframe[] {
  let out = keys.map((k) => ({ ...cloneModel(k), id: createId('kf') }))
  if (out.some((k) => k.time > duration)) out = (sliceKeyframes({ [path]: out }, 0, Math.max(0, duration))[path] ?? []).map((k) => ({ ...k, id: createId('kf') }))
  return out.filter((k) => k.time >= 0)
}

/**
 * Write a group onto a clip (no project needed; not for 'speed', which changes
 * the clip's length: use `pasteAttributes`). Returns false if the clip does not
 * carry the group. The target's own keyframes of the group are replaced.
 */
export function applyGroupToClip(target: Clip, id: AttributeGroupId, data: AttributeGroupData): boolean {
  if (id === 'speed') throw new TimelineError('Speed changes the clip length; use pasteAttributes')
  if (!clipHasGroup(target, id)) return false
  const g = attributeGroup(id)
  const values = cloneModel(data.values)

  // Effect ids are per clip: give the copies new ids and move their keyframes along.
  const effectIds = new Map<string, string>()
  if (id === 'effects' && Array.isArray(values['visual.effects'])) {
    for (const e of values['visual.effects'] as { id: string }[]) {
      const nid = createId('fx')
      effectIds.set(e.id, nid)
      e.id = nid
    }
  }
  if (id === 'textStyle') {
    const t = target as Extract<Clip, { type: 'text' }>
    const style = (values.text ?? {}) as Record<string, unknown>
    const next = { ...style, content: t.text.content } as Record<string, unknown>
    if (t.text.words) next.words = t.text.words
    // Style runs index the target's own text: keep them, never the source's.
    if (t.text.runs) next.runs = t.text.runs
    else delete next.runs
    values.text = next
  }
  if (id === 'animation') {
    // In/out presets are bounded by the target's length (both together fit in it).
    const anIn = values['visual.animationIn'] as { duration: number } | null | undefined
    const anOut = values['visual.animationOut'] as { duration: number } | null | undefined
    const d = target.duration
    if (anIn) anIn.duration = Math.max(1, Math.min(anIn.duration, d))
    if (anOut) anOut.duration = Math.max(1, Math.min(anOut.duration, d))
    if (anIn && anOut && anIn.duration + anOut.duration > d) {
      const k = d / (anIn.duration + anOut.duration)
      anIn.duration = Math.max(1, Math.floor(anIn.duration * k))
      anOut.duration = Math.max(1, Math.floor(anOut.duration * k))
    }
  }

  for (const f of g.fields) setField(target, f, f in values ? values[f] : undefined)
  for (const f of data.absent) setField(target, f, undefined)

  for (const path of Object.keys(target.keyframes)) if (keyframePathInGroup(g, path)) delete target.keyframes[path]
  for (const [path, keys] of Object.entries(data.keyframes)) {
    let p = path
    if (id === 'effects') {
      const m = /^visual\.effects\.([^.]+)\.(.+)$/.exec(path)
      const nid = m && effectIds.get(m[1])
      if (!m || !nid) continue
      p = `visual.effects.${nid}.${m[2]}`
    }
    const fitted = fitKeys(p, keys, target.duration)
    if (fitted.length) target.keyframes[p] = fitted
  }

  // Generated motion would overwrite pasted keyframes: pasting the transform / mask detaches it.
  if (id === 'transform' && target.trackingLink && (target.trackingLink.target ?? 'transform') === 'transform') target.trackingLink = null
  if (id === 'mask' && target.trackingLink?.target === 'mask') target.trackingLink = null
  if (id === 'transform' && target.type === 'video' && target.followCam) target.followCam = null
  return true
}

function applySpeed(p: Project, id: Id, data: AttributeGroupData): void {
  const c = p.clips[id]
  if (!c || !isMediaClip(c)) return
  const curve = data.values.speedCurve as { preset: string; points: { u: number; speed: number }[] } | null | undefined
  const speed = data.values.speed as number | undefined
  if (curve && curve.points?.length >= 2) {
    // A curve keeps the clip's source span; the length follows from the curve.
    setSpeedCurve(p, id, curve.points, curve.preset)
  } else if (typeof speed === 'number' && speed > 0) {
    setClipSpeed(p, id, speed)
  }
}

export interface PasteReport {
  /** Clips that received at least one group. */
  changed: Id[]
  /** Clips (or clip+group) left unchanged, with the reason. */
  skipped: { clipId: Id; group?: AttributeGroupId; reason: string }[]
}

/**
 * Paste the chosen groups of a snapshot onto clips. Groups a clip does not
 * carry are skipped for it; clips on locked tracks are skipped. Speed is
 * applied first so keyframes are clamped to the final length. Throws when
 * nothing could be pasted at all (so the edit leaves no undo step).
 */
export function pasteAttributes(p: Project, targetIds: readonly Id[], snapshot: AttributeSnapshot, groups: readonly AttributeGroupId[]): PasteReport {
  const report: PasteReport = { changed: [], skipped: [] }
  const wanted = ATTRIBUTE_GROUPS.map((g) => g.id).filter((g) => groups.includes(g) && snapshot.groups[g])
  if (!wanted.length) throw new TimelineError('Choose at least one attribute group to paste')
  for (const id of [...new Set(targetIds)]) {
    const c = p.clips[id]
    if (!c) continue
    if (getTrack(p, c.trackId)?.locked) {
      report.skipped.push({ clipId: id, reason: 'Track is locked' })
      continue
    }
    let changed = false
    const own = clipAttributeGroups(c)
    const order = wanted.includes('speed') ? ['speed' as const, ...wanted.filter((g) => g !== 'speed')] : wanted
    for (const g of order) {
      if (!own.includes(g)) {
        report.skipped.push({ clipId: id, group: g, reason: `${c.type} clips have no ${attributeGroup(g).label.toLowerCase()}` })
        continue
      }
      const data = snapshot.groups[g]!
      if (g === 'speed') {
        try {
          applySpeed(p, id, data)
          changed = true
        } catch (e) {
          report.skipped.push({ clipId: id, group: g, reason: e instanceof Error ? e.message : String(e) })
        }
        continue
      }
      const cur = p.clips[id]
      if (applyGroupToClip(cur, g, data)) changed = true
    }
    if (changed) report.changed.push(id)
  }
  if (!report.changed.length) throw new TimelineError(report.skipped[0]?.reason ? `Nothing pasted: ${report.skipped[0].reason}` : 'None of the selected clips can take these attributes')
  return report
}

/** Clip "families" that "Apply to all" treats as the same kind. */
function family(c: Clip): string {
  if (isBlurRegion(c)) return 'blur-region'
  if (c.type === 'video' || c.type === 'image') return 'media'
  return c.type
}

/** Clips that "Apply to all" would change: same kind, same track, carrying the group, not the source. */
export function applyToAllTargets(p: Project, sourceId: Id, group: AttributeGroupId): Id[] {
  const src = p.clips[sourceId]
  if (!src) return []
  return clipsOnTrack(p, src.trackId)
    .filter((c) => c.id !== src.id && family(c) === family(src) && clipHasGroup(c, group))
    .map((c) => c.id)
}

/**
 * "Apply to all": copy one group from a clip to every clip of the same kind on
 * its track (for the main track that is every main-track video/photo clip).
 * Returns the number of clips changed; throws if there are none.
 */
export function applyGroupToAll(p: Project, sourceId: Id, group: AttributeGroupId): number {
  const src = p.clips[sourceId]
  if (!src) throw new TimelineError('Clip not found')
  const data = extractGroup(src, group)
  if (!data) throw new TimelineError(`This clip has no ${attributeGroup(group).label.toLowerCase()}`)
  const targets = applyToAllTargets(p, sourceId, group)
  if (!targets.length) throw new TimelineError('There are no other clips of this kind on the track')
  const snap: AttributeSnapshot = { sourceClipId: src.id, sourceType: src.type, sourceName: src.name, sourceDuration: src.duration, groups: { [group]: data } }
  return pasteAttributes(p, targets, snap, [group]).changed.length
}

// ---------------------------------------------------------------------------
// Multi-clip editing helpers
// ---------------------------------------------------------------------------

/** Marker for "the selected clips disagree". */
export const MIXED = Symbol('mixed')
export type Mixed<T> = T | typeof MIXED

/** The common value of `get` over clips (deep-equal by JSON), MIXED when they differ, undefined for no clips. */
export function commonValue<T>(clips: readonly Clip[], get: (c: Clip) => T): Mixed<T> | undefined {
  let first: T | undefined
  let firstJson: string | undefined
  for (let i = 0; i < clips.length; i++) {
    const v = get(clips[i])
    const j = JSON.stringify(v ?? null)
    if (i === 0) {
      first = v
      firstJson = j
    } else if (j !== firstJson) return MIXED
  }
  return first
}

/** Groups that every clip of a multi-selection carries, in display order. */
export function sharedGroups(clips: readonly Clip[]): AttributeGroupId[] {
  if (!clips.length) return []
  const sets = clips.map((c) => new Set(clipAttributeGroups(c)))
  return ATTRIBUTE_GROUPS.map((g) => g.id).filter((id) => sets.every((s) => s.has(id)))
}

/** Clip-local time of the playhead, clamped into the clip. */
export function localTimeIn(c: Clip, playhead: Micros): Micros {
  return Math.max(0, Math.min(c.duration, playhead - c.start))
}

/** A numeric property of a clip as seen at the playhead (keyframes evaluated). */
export function animatableAt(c: Clip, path: string, playhead: Micros): number | undefined {
  return evaluateProperty(c, path, localTimeIn(c, playhead))
}

/**
 * Multi-clip edit: run `fn` on every listed clip that exists and is not on a
 * locked track (and passes `accept`). Returns how many clips were edited;
 * throws when none could be, so a failed edit leaves no undo step.
 */
export function editClips(p: Project, ids: readonly Id[], fn: (c: Clip) => void, accept: (c: Clip) => boolean = () => true): number {
  let n = 0
  let locked = 0
  for (const id of [...new Set(ids)]) {
    const c = p.clips[id]
    if (!c || !accept(c)) continue
    if (getTrack(p, c.trackId)?.locked) {
      locked++
      continue
    }
    fn(c)
    n++
  }
  if (!n) throw new TimelineError(locked ? 'The selected clips are on locked tracks' : 'None of the selected clips have this setting')
  return n
}

/**
 * Set a keyframable number on several clips: clips animating that property get
 * a keyframe at the playhead (like single-clip editing), the rest a static value.
 */
export function setAnimatableOnClips(p: Project, ids: readonly Id[], path: string, value: number, playhead: Micros): number {
  return editClips(
    p,
    ids,
    (c) => setAnimatable(c as never, path, value, localTimeIn(c, playhead)),
    (c) => getField(c, path) !== undefined || !!c.keyframes[path]?.length
  )
}
