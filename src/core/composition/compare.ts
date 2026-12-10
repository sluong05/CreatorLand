/**
 * Before/after compare (CO-018): the project as it looks without the colour
 * work of some clips: Adjust (and its keyframes), colour grade, LUT slot and
 * filter are dropped, adjustment layers among the targets are switched off.
 * Pure and preview-only: the player draws this next to the real project; the
 * real project, undo history and export never see it.
 */
import { createColorAdjustments } from '../model/factories'
import type { Clip, Id, Project } from '../model/types'

/** Clip ids the compare applies to: the selected visual clips, else every visual clip. */
export function compareTargets(p: Project, selection: readonly Id[]): Id[] {
  const sel = selection.filter((id) => p.clips[id] && p.clips[id].type !== 'audio')
  if (sel.length) return sel
  return Object.values(p.clips)
    .filter((c) => c.type !== 'audio')
    .map((c) => c.id)
}

/** `p` with the colour stages of `ids` bypassed (a new object; `p` is untouched). */
export function withoutColour(p: Project, ids: readonly Id[]): Project {
  const clips: Record<Id, Clip> = { ...p.clips }
  let changed = false
  for (const id of ids) {
    const c = p.clips[id]
    if (!c || c.type === 'audio') continue
    changed = true
    if (c.type === 'adjustment') {
      clips[id] = { ...c, enabled: false }
      continue
    }
    const keyframes = Object.fromEntries(Object.entries(c.keyframes).filter(([k]) => !k.startsWith('visual.adjustments.') && !k.startsWith('visual.color.')))
    // Blur, sharpen and vignette are look tools, not colour: keep them.
    const adjustments = { ...createColorAdjustments(), blur: c.visual.adjustments.blur, sharpen: c.visual.adjustments.sharpen, vignette: c.visual.adjustments.vignette }
    for (const k of ['blur', 'sharpen', 'vignette'] as const) {
      const kf = c.keyframes[`visual.adjustments.${k}`]
      if (kf) keyframes[`visual.adjustments.${k}`] = kf
    }
    clips[id] = { ...c, keyframes, visual: { ...c.visual, adjustments, color: undefined, filter: null, lut: null, adjustMix: 1 } } as Clip
  }
  return changed ? { ...p, clips } : p
}
