/**
 * Project file migrations. `migrateProject` takes any parsed JSON from disk and
 * returns a current-schema Project (or throws). Add a step to MIGRATIONS
 * whenever PROJECT_SCHEMA_VERSION is bumped.
 */
import { sanitizeGuides } from '../composition/guides'
import { normalizeVoiceEffect } from '../audio/voiceEffects'
import { normalizeAudioFx } from '../audio/audioFx'
import { TRACK_HEIGHT_MAX, TRACK_HEIGHT_MIN } from './trackHeight'
import { PROJECT_SCHEMA_VERSION, type Mask, type Project } from './types'
import { maskWithDefaults } from '../mask/shapes'
import { rootView } from '../timeline/compound'

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>

/**
 * MIGRATIONS[n] upgrades a schemaVersion n document to n+1. Every step must
 * exist for 1 .. PROJECT_SCHEMA_VERSION - 1 (tests/core/schemaMigrations.test.ts).
 */
export const MIGRATIONS: Record<number, Migration> = {
  // 1 -> 2 (PM-022): every field added since schema 1 is optional and filled
  // by fillOptionalDefaults, so the step only normalises containers that
  // schema-1 files may lack or hold in an older shape.
  1: (doc) => {
    if (doc.sequences != null && (typeof doc.sequences !== 'object' || Array.isArray(doc.sequences))) delete doc.sequences
    if (!Array.isArray(doc.markers)) doc.markers = []
    return doc
  }
}

export class ProjectFormatError extends Error {}

/** The file was written by a newer CreatorLand (higher schema). Never opened, never replaced by its backup. */
export class NewerProjectError extends ProjectFormatError {
  constructor(readonly fileVersion: number) {
    super(
      `This project was saved by a newer version of CreatorLand (project format ${fileVersion}; this version reads up to ${PROJECT_SCHEMA_VERSION}). Update CreatorLand to open it. The file was not changed.`
    )
  }
}

export function migrateProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object') throw new ProjectFormatError('Project file is not a JSON object')
  let doc = raw as Record<string, unknown>
  let version = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 0
  if (version > PROJECT_SCHEMA_VERSION) throw new NewerProjectError(version)
  while (version < PROJECT_SCHEMA_VERSION) {
    const step = MIGRATIONS[version]
    if (!step) throw new ProjectFormatError(`No migration from schema ${version}`)
    doc = step(doc)
    version++
    doc.schemaVersion = version
  }
  fillOptionalDefaults(doc)
  fillAudioToolDefaults(doc)
  // A project is always opened at its root timeline (compound clips closed).
  return rootView(doc as unknown as Project)
}

/**
 * Additive, version-free defaults for fields added after a schema version
 * shipped (older files simply lack them). Never changes existing values.
 */
function fillOptionalDefaults(doc: Record<string, unknown>): void {
  const settings = doc.settings as Record<string, unknown> | undefined
  if (settings && typeof settings === 'object') {
    if (typeof settings.mainMagnet !== 'boolean') settings.mainMagnet = false
    if (typeof settings.linkage !== 'boolean') settings.linkage = true
    // Player guides (KB-034): well-formed entries only.
    if (settings.guides !== undefined) {
      const g = sanitizeGuides(settings.guides)
      if (g) settings.guides = g
      else delete settings.guides
    }
  }
  // A range must be two finite times with in < out; anything else means "no range".
  const range = doc.range as { in?: unknown; out?: unknown } | null | undefined
  if (range !== undefined && !(range && typeof range.in === 'number' && typeof range.out === 'number' && Number.isFinite(range.in) && Number.isFinite(range.out) && range.in >= 0 && range.in < range.out)) doc.range = null
  fillClipDefaults(doc.clips)
  // Compound clips (TL-019): nested sequences hold clips too.
  const seqs = doc.sequences as Record<string, Record<string, unknown>> | undefined
  if (seqs !== undefined && (!seqs || typeof seqs !== 'object')) delete doc.sequences
  else if (seqs) {
    for (const [id, sq] of Object.entries(seqs)) {
      if (!sq || typeof sq !== 'object' || !Array.isArray(sq.tracks) || !sq.clips || typeof sq.clips !== 'object') {
        delete seqs[id]
        continue
      }
      if (!sq.transitions || typeof sq.transitions !== 'object') sq.transitions = {}
      if (!Array.isArray(sq.markers)) sq.markers = []
      if (typeof sq.name !== 'string') sq.name = 'Compound'
      sq.id = id
      fillClipDefaults(sq.clips)
    }
  }
}

/** Per-clip optional defaults (top-level clips and clips inside nested sequences). */
function fillClipDefaults(raw: unknown): void {
  const clips = raw as Record<string, { visual?: { mask?: Record<string, unknown> } }> | undefined
  if (!clips || typeof clips !== 'object') return
  fillColorDefaults(clips as Record<string, { visual?: Record<string, unknown> }>)
  for (const c of Object.values(clips)) {
    const m = c?.visual?.mask
    if (!m || typeof m !== 'object') continue
    const d = maskWithDefaults(m as unknown as Mask)
    for (const k of ['expansion', 'sides', 'innerRadius', 'text', 'fontFamily', 'bold', 'points', 'closed'] as const) if (m[k] === undefined) m[k] = d[k]
  }
  // Extra masks (MK-017): keep well-formed entries only, with an id, a mode and the mask defaults.
  for (const c of Object.values(clips) as { visual?: Record<string, unknown> }[]) {
    const v = c?.visual
    if (!v || v.masks === undefined) continue
    if (!Array.isArray(v.masks)) {
      delete v.masks
      continue
    }
    v.masks = (v.masks as Record<string, unknown>[])
      .filter((m) => m && typeof m === 'object' && typeof m.shape === 'string' && typeof m.centerX === 'number')
      .map((m, i) => ({
        ...maskWithDefaults(m as unknown as Mask),
        ...m,
        id: typeof m.id === 'string' && m.id ? m.id : `m${i + 1}`,
        mode: m.mode === 'subtract' || m.mode === 'intersect' ? m.mode : 'add'
      }))
  }
  // Audio pan / channel select (AU-055).
  for (const c of Object.values(clips) as { audio?: Record<string, unknown> }[]) {
    const a = c?.audio
    if (!a || typeof a !== 'object') continue
    if (typeof a.pan !== 'number') a.pan = 0
    if (typeof a.channels !== 'string') a.channels = 'stereo'
  }
  // Clip markers (TL-034): drop anything that is not a list of {id, time, label, color}.
  for (const c of Object.values(clips) as { markers?: unknown }[]) {
    if (!c || c.markers === undefined) continue
    const ok = Array.isArray(c.markers) ? c.markers.filter((m) => m && typeof m === 'object' && typeof m.id === 'string' && Number.isFinite(m.time)) : []
    for (const m of ok) {
      if (typeof m.label !== 'string') m.label = ''
      if (typeof m.color !== 'string') m.color = '#f5a524'
    }
    if (ok.length) c.markers = ok
    else delete c.markers
  }
  // Background removal (MK-012): a well-formed cutout or none.
  for (const c of Object.values(clips) as { visual?: Record<string, unknown> }[]) {
    const v = c?.visual
    if (!v || v.cutout == null) continue
    const k = v.cutout as Record<string, unknown>
    if (typeof k !== 'object' || typeof k.enabled !== 'boolean' || !Number.isFinite(k.startUs) || !Number.isFinite(k.endUs)) {
      delete v.cutout
      continue
    }
    if (k.subject !== 'object') k.subject = 'people'
    if (k.path !== undefined && typeof k.path !== 'string') delete k.path
  }
}

/**
 * Colour fields added in batch 1F: vibrance / whites / blacks adjustments
 * (neutral 0) and the separate imported-LUT slot `visual.lut` (null = none).
 * Older projects that carried an imported LUT in the filter slot keep it there
 * and render exactly as before.
 */
function fillColorDefaults(clips: Record<string, { visual?: Record<string, unknown> }>): void {
  for (const c of Object.values(clips)) {
    const v = c?.visual
    if (!v || typeof v !== 'object') continue
    const a = v.adjustments as Record<string, unknown> | undefined
    if (a && typeof a === 'object') for (const k of ['vibrance', 'whites', 'blacks', 'clarity', 'brilliance', 'fade', 'grain', 'skinProtect']) if (typeof a[k] !== 'number') a[k] = 0
    // Offset colour wheel (CO-009).
    const wh = (v.color as { wheels?: Record<string, unknown> } | undefined)?.wheels
    if (wh && typeof wh === 'object' && (!wh.offset || typeof wh.offset !== 'object')) wh.offset = { x: 0, y: 0, luma: 0 }
    if (v.lut === undefined) v.lut = null
    // Stacking order + Adjust intensity (CO-025).
    if (v.lookOrder !== 'adjust-first' && v.lookOrder !== 'filter-first') v.lookOrder = 'adjust-first'
    if (typeof v.adjustMix !== 'number' || !Number.isFinite(v.adjustMix)) v.adjustMix = 1
  }
  // Adjustment layers / effect segments (FX-004): absent target = layers below.
  for (const c of Object.values(clips) as Record<string, unknown>[]) {
    if (c?.type === 'adjustment' && c.applyTo !== 'main' && c.applyTo !== 'below') c.applyTo = 'below'
  }
}

/**
 * Batch 2D audio fields (all optional): manual beat edits on media, track
 * height, voice changer and live audio effects on clips. Malformed values are
 * dropped (they would otherwise break playback); valid ones are kept as-is.
 */
export function fillAudioToolDefaults(doc: Record<string, unknown>): void {
  const nums = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x))
  const media = doc.media as Record<string, Record<string, unknown>> | undefined
  if (media && typeof media === 'object')
    for (const m of Object.values(media)) {
      if (!m || typeof m !== 'object' || m.beatEdits === undefined) continue
      const e = m.beatEdits as { added?: unknown; removed?: unknown } | null
      if (!e || typeof e !== 'object' || !nums(e.added) || !nums(e.removed)) delete m.beatEdits
    }
  const tracks = doc.tracks as Record<string, unknown>[] | undefined
  if (Array.isArray(tracks))
    for (const t of tracks) {
      if (!t || typeof t !== 'object' || t.height === undefined) continue
      if (typeof t.height !== 'number' || !Number.isFinite(t.height)) delete t.height
      else t.height = Math.round(Math.max(TRACK_HEIGHT_MIN, Math.min(TRACK_HEIGHT_MAX, t.height)))
    }
  const clips = doc.clips as Record<string, { audio?: Record<string, unknown> }> | undefined
  if (clips && typeof clips === 'object')
    for (const c of Object.values(clips)) {
      const a = c?.audio
      if (!a || typeof a !== 'object') continue
      if (a.voiceEffect !== undefined) a.voiceEffect = normalizeVoiceEffect(a.voiceEffect)
      if (a.fx !== undefined) a.fx = normalizeAudioFx(a.fx)
      // AU-020: anything but a known stem means the full mix.
      if (a.stem !== undefined && a.stem !== 'vocals' && a.stem !== 'music') delete a.stem
    }
}
