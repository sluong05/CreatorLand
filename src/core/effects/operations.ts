/**
 * Project operations for effects, filters, loop animations and transitions.
 * Pure draft mutations like timeline/operations.ts (throw TimelineError on bad
 * input); call them inside `editorStore.apply(label, recipe)`.
 */
import type { AnimationPreset, EffectType, Id, LookOrder, Project, TransitionType, VisualClip } from '../model/types'
import type { Micros } from '../model/time'
import { clipEnd } from '../model/queries'
import { isVisualTrackKind } from '../model/queries'
import { TimelineError, addTrack, setTransition } from '../timeline/operations'
import { createEffect, effectDef } from './catalog'

function visualClip(p: Project, id: Id): VisualClip {
  const c = p.clips[id]
  if (!c) throw new TimelineError('Clip not found')
  if (c.type === 'audio') throw new TimelineError('Effects apply to video, photo, text and sticker clips')
  return c
}

/** Append an effect with default parameters; returns its id. */
export function addEffect(p: Project, clipId: Id, type: EffectType): Id {
  if (!effectDef(type)) throw new TimelineError(`Unknown effect: ${type}`)
  const c = visualClip(p, clipId)
  const fx = createEffect(type)
  c.visual.effects.push(fx)
  return fx.id
}

export function removeEffect(p: Project, clipId: Id, effectId: Id): void {
  const c = visualClip(p, clipId)
  c.visual.effects = c.visual.effects.filter((e) => e.id !== effectId)
  for (const k of Object.keys(c.keyframes)) if (k.startsWith(`visual.effects.${effectId}.`)) delete c.keyframes[k]
}

/** Move an effect up (-1) or down (+1) in the chain. */
export function moveEffect(p: Project, clipId: Id, effectId: Id, delta: number): void {
  const c = visualClip(p, clipId)
  const i = c.visual.effects.findIndex((e) => e.id === effectId)
  const j = i + delta
  if (i < 0 || j < 0 || j >= c.visual.effects.length) return
  const [e] = c.visual.effects.splice(i, 1)
  c.visual.effects.splice(j, 0, e)
}

export function setEffectParam(p: Project, clipId: Id, effectId: Id, key: string, value: number): void {
  const c = visualClip(p, clipId)
  const e = c.visual.effects.find((x) => x.id === effectId)
  if (!e) throw new TimelineError('Effect not found')
  const d = effectDef(e.type)?.params.find((x) => x.key === key)
  if (!d) throw new TimelineError(`Unknown parameter ${key}`)
  if (!Number.isFinite(value)) throw new TimelineError('Invalid value')
  e.params[key] = Math.min(d.max, Math.max(d.min, value))
}

export function setEffectEnabled(p: Project, clipId: Id, effectId: Id, enabled: boolean): void {
  const e = visualClip(p, clipId).visual.effects.find((x) => x.id === effectId)
  if (e) e.enabled = enabled
}

/** Set (or clear with null) the clip's filter look. */
export function setFilter(p: Project, clipId: Id, presetId: string | null, intensity = 0.8): void {
  const c = visualClip(p, clipId)
  c.visual.filter = presetId ? { presetId, intensity: Math.min(1, Math.max(0, intensity)) } : null
  if (!presetId) delete c.keyframes['visual.filter.intensity']
}

/** Set (or clear with null) the clip's imported LUT slot (`visual.lut`, applied before the filter). */
export function setLutSlot(p: Project, clipId: Id, presetId: string | null, intensity = 1): void {
  const c = visualClip(p, clipId)
  c.visual.lut = presetId ? { presetId, intensity: Math.min(1, Math.max(0, Number.isFinite(intensity) ? intensity : 1)) } : null
}

export function setLoopAnimation(p: Project, clipId: Id, preset: AnimationPreset, period: Micros = 1_000_000): void {
  const c = visualClip(p, clipId)
  c.visual.animationLoop = preset === 'none' ? null : { preset, duration: Math.max(100_000, period) }
}

export interface Cut {
  fromClipId: Id
  toClipId: Id
  time: Micros
}

/** Every cut between two touching visual clips on the same track. */
export function visualCuts(p: Project): Cut[] {
  const cuts: Cut[] = []
  for (const track of p.tracks) {
    if (!isVisualTrackKind(track.kind)) continue
    const clips = Object.values(p.clips)
      .filter((c) => c.trackId === track.id && c.type !== 'audio' && c.type !== 'adjustment')
      .sort((a, b) => a.start - b.start)
    for (let i = 1; i < clips.length; i++) {
      if (clipEnd(clips[i - 1]) === clips[i].start) cuts.push({ fromClipId: clips[i - 1].id, toClipId: clips[i].id, time: clips[i].start })
    }
  }
  return cuts
}

/**
 * The cut a transition dropped "here" should go on: the selected clip's cut
 * nearest the playhead, else any cut within `maxDistance` of the playhead.
 */
export function cutNear(p: Project, t: Micros, selectedClipId?: Id | null, maxDistance: Micros = 2_000_000): Cut | null {
  let cuts = visualCuts(p)
  if (selectedClipId) {
    const mine = cuts.filter((c) => c.fromClipId === selectedClipId || c.toClipId === selectedClipId)
    if (mine.length) cuts = mine
    else if (p.clips[selectedClipId]) return null
  }
  let best: Cut | null = null
  for (const c of cuts) if (!best || Math.abs(c.time - t) < Math.abs(best.time - t)) best = c
  if (!best) return null
  if (!selectedClipId && Math.abs(best.time - t) > maxDistance) return null
  return best
}

/** Add or replace the transition at the cut near `t`. Returns the transition id. */
export function applyTransitionNear(p: Project, t: Micros, type: TransitionType, duration: Micros, selectedClipId?: Id | null): Id {
  const cut = cutNear(p, t, selectedClipId)
  if (!cut) throw new TimelineError('Put two clips back to back on a track, then move the playhead to the cut (or select one of them)')
  return setTransition(p, cut.fromClipId, cut.toClipId, type, duration)
}

/**
 * A video track for an overlay (sticker) at [start, start+duration): any free
 * unlocked video track ABOVE the bottom-most (main) video track, else a new
 * track at the top. Never the main track, so stickers sit over the footage.
 */
export function findOverlayTrack(p: Project, start: Micros, duration: Micros): Id {
  const videoTracks = p.tracks.filter((t) => t.kind === 'video')
  const main = videoTracks[videoTracks.length - 1]
  for (const t of videoTracks) {
    if (t === main || t.locked) continue
    const busy = Object.values(p.clips).some((c) => c.trackId === t.id && c.start < start + duration && start < clipEnd(c))
    if (!busy) return t.id
  }
  return addTrack(p, 'video', 0).id
}

/** Stacking order of the clip's colour stages (CO-025). */
export function setLookOrder(p: Project, clipIds: readonly Id[], order: LookOrder): void {
  if (order !== 'adjust-first' && order !== 'filter-first') throw new TimelineError('Invalid order')
  for (const id of clipIds) visualClip(p, id).visual.lookOrder = order
}

/** Intensity 0..1 of the clip's Adjust section (CO-025). */
export function setAdjustMix(p: Project, clipIds: readonly Id[], mix: number): void {
  if (!Number.isFinite(mix)) throw new TimelineError('Invalid intensity')
  const v = Math.min(1, Math.max(0, mix))
  for (const id of clipIds) visualClip(p, id).visual.adjustMix = v
}
