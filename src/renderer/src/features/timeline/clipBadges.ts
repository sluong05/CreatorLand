/**
 * TL-043 clip badges: what a clip carries, derived from its model, for the
 * small icons on the timeline clip (speed, reverse and missing media keep their
 * text badges in ClipView). Pure, so the list is unit-tested.
 */
import type { Clip } from '@core/model/types'

export type ClipBadgeId = 'filter' | 'effects' | 'mask' | 'chroma' | 'animation' | 'keyframes' | 'muted' | 'stabilized' | 'curve'

export interface ClipBadge {
  id: ClipBadgeId
  /** Tooltip / accessible name. */
  label: string
}

export function clipBadges(c: Clip): ClipBadge[] {
  const out: ClipBadge[] = []
  if ('visual' in c) {
    const v = c.visual
    if (v.filter || v.lut) out.push({ id: 'filter', label: v.filter && v.lut ? 'Filter and LUT' : v.lut ? 'LUT' : 'Filter' })
    const fx = v.effects.filter((e) => e.enabled !== false).length
    if (fx) out.push({ id: 'effects', label: fx === 1 ? '1 effect' : `${fx} effects` })
    if (v.mask && v.mask.shape !== 'none') out.push({ id: 'mask', label: 'Mask' })
    if (v.chromaKey?.enabled) out.push({ id: 'chroma', label: 'Chroma key' })
    const anim = [v.animationIn && v.animationIn.preset !== 'none' ? 'in' : '', v.animationOut && v.animationOut.preset !== 'none' ? 'out' : '', v.animationLoop && v.animationLoop.preset !== 'none' ? 'loop' : ''].filter(Boolean)
    if (anim.length) out.push({ id: 'animation', label: `Animation (${anim.join(', ')})` })
  }
  const keyed = Object.values(c.keyframes ?? {}).filter((k) => k && k.length).length
  if (keyed) out.push({ id: 'keyframes', label: keyed === 1 ? 'Keyframes on 1 property' : `Keyframes on ${keyed} properties` })
  if ((c.type === 'video' && !c.audioDetached && !c.freezeFrame) || c.type === 'audio') {
    if (c.audio.muted || (c.audio.volume <= 0 && !c.keyframes['audio.volume']?.length)) out.push({ id: 'muted', label: 'Muted' })
  }
  if (c.type === 'video' && c.stabilization) out.push({ id: 'stabilized', label: 'Stabilized' })
  if ((c.type === 'video' || c.type === 'audio') && c.speedCurve) out.push({ id: 'curve', label: 'Speed curve' })
  return out
}
