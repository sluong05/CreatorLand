/**
 * Library items dragged onto the timeline: transitions (onto a cut), effects
 * and filters (onto a clip), stickers and text (onto a time on a track).
 *
 * The card puts a typed payload on the drag (ASSET_DRAG_TYPE). `dragover`
 * cannot read drag data, so the payload of the drag in progress is also kept
 * here (`activeAssetDrag`) for the timeline's drop highlight. Clicking a card
 * still applies it at the selection / playhead.
 */
import { addEffect, setFilter } from '@core/effects/operations'
import { effectDef } from '@core/effects/catalog'
import { transitionName } from '@core/effects/transitions'
import { addClip, setTransition } from '@core/timeline/operations'
import { clampTransitionDuration, nearestCut } from '@core/timeline/transitions'
import { textTrackForDrop, visualClipAt } from '@core/timeline/assetDrop'
import { addEffectSegment, type SegmentLook } from '@core/timeline/adjustment'
import { createTextClip } from '@core/model/factories'
import { markUsed } from '../../state/userLibrary'
import { textDurationPref } from '../settings/appPrefs'
import { BUILT_IN_TEMPLATES, insertTemplate } from '@core/text/templates'
import type { Cut } from '@core/effects/operations'
import type { Micros } from '@core/model/time'
import type { Clip, EffectType, Id, Project, TextProps, TransitionType } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { useUserTemplates } from '../text/userTemplates'
import { addBuiltinSticker, addStickerFile } from './StickersTab'

export const ASSET_DRAG_TYPE = 'application/x-creatorland-asset'

export type AssetRef =
  | { kind: 'transition'; type: TransitionType; duration: Micros }
  | { kind: 'effect'; type: EffectType }
  | { kind: 'filter'; id: string | null; name: string }
  | { kind: 'sticker'; id: string }
  | { kind: 'stickerFile'; path: string; name: string }
  | { kind: 'text'; text: Partial<TextProps>; label: string }
  | { kind: 'textTemplate'; id: string }

/** Where a sticker/text drop goes: the time, and the track under the pointer (a hint). */
export interface DropPlace {
  at: Micros
  trackId?: Id | null
}

let active: AssetRef | null = null

/** The library item being dragged right now (for dragover highlights). */
export function activeAssetDrag(): AssetRef | null {
  return active
}

export function decodeAssetRef(s: string): AssetRef | null {
  if (!s) return null
  try {
    const v = JSON.parse(s) as AssetRef
    switch (v?.kind) {
      case 'transition':
        return typeof v.type === 'string' && Number.isFinite(v.duration) ? v : null
      case 'effect':
        return effectDef(v.type) ? v : null
      case 'filter':
        return (v.id === null || typeof v.id === 'string') && typeof v.name === 'string' ? v : null
      case 'sticker':
      case 'textTemplate':
        return typeof v.id === 'string' ? v : null
      case 'stickerFile':
        return typeof v.path === 'string' && typeof v.name === 'string' ? v : null
      case 'text':
        return v.text && typeof v.text === 'object' && typeof v.label === 'string' ? v : null
    }
  } catch {
    // not ours
  }
  return null
}

/** Props that make a library card draggable onto the timeline. `ref` may be a function (read at drag start). */
export function assetDragProps(ref: AssetRef | (() => AssetRef)) {
  return {
    draggable: true as const,
    onDragStart(e: React.DragEvent) {
      const r = typeof ref === 'function' ? ref() : ref
      active = r
      e.dataTransfer.setData(ASSET_DRAG_TYPE, JSON.stringify(r))
      e.dataTransfer.effectAllowed = 'copy'
    },
    onDragEnd() {
      active = null
    }
  }
}

export function clearAssetDrag(): void {
  active = null
}

/** What a drop of `ref` at (t, trackId) would hit; null = nothing there. */
export type AssetDropTarget = { kind: 'cut'; cut: Cut } | { kind: 'clip'; clip: Clip } | { kind: 'spot'; at: Micros; trackId: Id | null }

export function assetDropTarget(p: Project, ref: AssetRef, t: Micros, trackId: Id | null, cutReach: Micros): AssetDropTarget | null {
  switch (ref.kind) {
    case 'transition': {
      const cut = nearestCut(p, t, cutReach, trackId) ?? (trackId ? null : nearestCut(p, t, cutReach))
      return cut ? { kind: 'cut', cut } : null
    }
    case 'effect':
    case 'filter': {
      const clip = visualClipAt(p, trackId, t)
      if (clip) return { kind: 'clip', clip }
      // Empty timeline time: the effect / filter becomes its own segment (FX-004, FX-022).
      if (ref.kind === 'filter' && !ref.id) return null
      return { kind: 'spot', at: Math.max(0, t), trackId }
    }
    default:
      return { kind: 'spot', at: t, trackId }
  }
}

/** Create an effect / filter segment at `at` (one undo step) and select it. */
export function addSegmentAt(at: Micros, look: SegmentLook): boolean {
  const name = look.kind === 'effect' ? (effectDef(look.type)?.name ?? look.type) : look.name
  const r = editorStore.getState().apply(`Add ${name} segment`, (p) => addEffectSegment(p, at, look))
  if (!r.ok) {
    toast(r.error, 'error')
    return false
  }
  editorStore.getState().select([r.value])
  toast(`${name} segment added`, 'success')
  return true
}

function templateById(id: string) {
  return BUILT_IN_TEMPLATES.find((x) => x.id === id) ?? useUserTemplates.getState().templates.find((x) => x.id === id)
}

/** Apply a dropped library item. Returns false (after telling the user) when there is nothing to drop on. */
async function dropAssetInner(ref: AssetRef, target: AssetDropTarget | null): Promise<boolean> {
  const st = editorStore.getState()
  const fail = (msg: string) => {
    toast(msg, 'error')
    return false
  }
  if (!target) {
    if (ref.kind === 'transition') return fail('Drop the transition on a cut between two touching clips')
    return fail(`Drop the ${ref.kind} on a video, photo, sticker or text clip`)
  }
  switch (ref.kind) {
    case 'transition': {
      if (target.kind !== 'cut') return false
      const { fromClipId, toClipId } = target.cut
      const r = st.apply(`Transition: ${transitionName(ref.type)}`, (p) => setTransition(p, fromClipId, toClipId, ref.type, clampTransitionDuration(p, fromClipId, toClipId, ref.duration)))
      if (!r.ok) return fail(r.error)
      editorStore.getState().selectTransition(r.value)
      toast(`${transitionName(ref.type)} added at the cut`, 'success')
      return true
    }
    case 'effect': {
      if (target.kind === 'spot') return addSegmentAt(target.at, { kind: 'effect', type: ref.type })
      if (target.kind !== 'clip') return false
      const name = effectDef(ref.type)?.name ?? ref.type
      const r = st.apply(`Add ${name}`, (p) => addEffect(p, target.clip.id, ref.type))
      if (!r.ok) return fail(r.error)
      editorStore.getState().select([target.clip.id], { expandGroups: false })
      toast(`${name} added`, 'success')
      return true
    }
    case 'filter': {
      if (target.kind === 'spot') return ref.id ? addSegmentAt(target.at, { kind: 'filter', presetId: ref.id, name: ref.name }) : false
      if (target.kind !== 'clip') return false
      const id = target.clip.id
      const r = st.apply(ref.id ? `Filter: ${ref.name}` : 'Remove filter', (p) => {
        const c = p.clips[id]
        const keep = c && c.type !== 'audio' && c.visual.filter ? c.visual.filter.intensity : 0.8
        setFilter(p, id, ref.id, keep)
      })
      if (!r.ok) return fail(r.error)
      editorStore.getState().select([id], { expandGroups: false })
      return true
    }
    case 'sticker':
    case 'stickerFile': {
      if (target.kind !== 'spot') return false
      const place = { at: target.at, trackId: target.trackId }
      const id = ref.kind === 'sticker' ? await addBuiltinSticker(ref.id, place) : await addStickerFile(ref.path, ref.name, 'none', place)
      return !!id
    }
    case 'text': {
      if (target.kind !== 'spot') return false
      const r = st.apply(ref.label, (p) => {
        const draft = createTextClip({ trackId: '', start: target.at }, ref.text, textDurationPref())
        const trackId = textTrackForDrop(p, draft.start, draft.duration, target.trackId)
        return addClip(p, { ...draft, trackId }).id
      })
      if (!r.ok) return fail(r.error)
      editorStore.getState().select([r.value])
      return true
    }
    case 'textTemplate': {
      if (target.kind !== 'spot') return false
      const tpl = templateById(ref.id)
      if (!tpl) return fail('That template no longer exists')
      const r = st.apply(`Add ${tpl.name}`, (p) => insertTemplate(p, tpl, target.at))
      if (!r.ok) return fail(r.error)
      editorStore.getState().select(r.value)
      return true
    }
  }
}


/** Apply a dropped library item; a successful drop counts as using it (Recent). */
export async function dropAsset(ref: AssetRef, target: AssetDropTarget | null): Promise<boolean> {
  const ok = await dropAssetInner(ref, target)
  if (ok) {
    if (ref.kind === 'transition') markUsed('transition', ref.type)
    else if (ref.kind === 'effect') markUsed('effect', ref.type)
    else if (ref.kind === 'filter') markUsed('filter', ref.id)
    else if (ref.kind === 'sticker') markUsed('sticker', ref.id)
    else if (ref.kind === 'textTemplate') markUsed('textTemplate', ref.id)
  }
  return ok
}
