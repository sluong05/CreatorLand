/**
 * Factory defaults per attribute group (UI-013 "Reset" buttons on section
 * headers). A reset writes the values a freshly created clip of the same type
 * would have for that group (core/model/factories.ts), through the same
 * attribute-group machinery as copy/paste, so what a group contains is defined
 * once (core/timeline/attributes.ts). Keyframes of the group are removed.
 */
import { createAudioProps, createTextProps, createVisualProps } from '../model/factories'
import { cloneModel } from '../model/ids'
import type { Clip, Id, Project, VisualProps } from '../model/types'
import { getTrack } from '../model/queries'
import { applyGroupToClip, attributeGroup, clipHasGroup, extractGroup, type AttributeGroupData, type AttributeGroupId } from './attributes'
import { setClipSpeed, TimelineError } from './operations'

/** Visual props a new clip of this type starts with. */
function defaultVisual(c: Clip): VisualProps {
  switch (c.type) {
    case 'text':
      return createVisualProps({ fit: 'none' })
    case 'shape':
      return createVisualProps({ fit: 'stretch', transform: { x: 0.5, y: 0.5, scaleX: 0.3, scaleY: 0.3, lockAspect: false, rotation: 0, flipH: false, flipV: false } })
    case 'adjustment':
      return createVisualProps({ fit: 'stretch' })
    default:
      return createVisualProps()
  }
}

/** A copy of the clip with every group at its factory default (content, timing and media kept). */
export function defaultsClip(c: Clip): Clip {
  const d = cloneModel(c) as Clip & Record<string, unknown>
  d.keyframes = {}
  if ('visual' in d) {
    const v = defaultVisual(c)
    // Optional visual fields a new clip does not have.
    for (const k of Object.keys(v) as (keyof VisualProps)[]) if (v[k] === undefined) delete v[k]
    d.visual = v
  }
  if ('audio' in d) d.audio = createAudioProps()
  if (d.type === 'text') d.text = { ...createTextProps(), content: d.text.content, ...(d.text.words ? { words: d.text.words } : {}) }
  if ('speed' in d) {
    d.speed = 1
    delete d.speedCurve
  }
  return d
}

/** The group's factory values for this clip, or null when the clip does not carry it. */
export function defaultGroupData(c: Clip, id: AttributeGroupId): AttributeGroupData | null {
  if (!clipHasGroup(c, id)) return null
  const data = extractGroup(defaultsClip(c), id)
  if (!data) return null
  // Fields the default clip lacks are removed from the target.
  for (const f of attributeGroup(id).fields) if (!(f in data.values) && !data.absent.includes(f)) data.absent.push(f)
  return data
}

/** Is the group already at its defaults (values and no keyframes)? */
export function groupIsDefault(c: Clip, id: AttributeGroupId): boolean {
  const cur = extractGroup(c, id)
  const def = defaultGroupData(c, id)
  if (!cur || !def) return true
  if (Object.keys(cur.keyframes).length) return false
  const norm = (d: AttributeGroupData) => JSON.stringify(Object.fromEntries(Object.entries(d.values).sort(([a], [b]) => a.localeCompare(b))))
  return norm(cur) === norm(def)
}

/**
 * Reset one group on clips to the factory defaults. Clips on locked tracks or
 * without the group are skipped; throws when nothing could be reset.
 */
export function resetGroup(p: Project, clipIds: readonly Id[], id: AttributeGroupId): Id[] {
  const changed: Id[] = []
  for (const cid of [...new Set(clipIds)]) {
    const c = p.clips[cid]
    if (!c || getTrack(p, c.trackId)?.locked) continue
    const data = defaultGroupData(c, id)
    if (!data) continue
    if (id === 'speed') setClipSpeed(p, cid, 1)
    else applyGroupToClip(c, id, data)
    changed.push(cid)
  }
  if (!changed.length) throw new TimelineError(`Nothing to reset: the clip has no ${attributeGroup(id).label.toLowerCase()} settings`)
  return changed
}
