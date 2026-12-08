/**
 * Card thumbnails for effects and filters, computed from a source frame (the
 * user's clip, see liveThumbs.ts) with the same CPU look code the renderer
 * uses, so a card shows what the effect really does to this footage.
 */
import { applyLookCpu, pixelEffects } from '@core/effects/look'
import { createEffect } from '@core/effects/catalog'
import type { Lut } from '@core/effects/lut'
import type { Effect, EffectType } from '@core/model/types'
import { imageToUrl } from './liveThumbs'

/** Effect instance used for card previews (a few defaults are too subtle at thumbnail size). */
export function thumbEffect(type: EffectType): Effect {
  const e = createEffect(type)
  if ('amount' in e.params && (type === 'glitch' || type === 'tv-static')) e.params.amount = 0.8
  return e
}

export function effectPixels(img: ImageData, type: EffectType, time: number): Uint8ClampedArray {
  const d = img.data.slice()
  applyLookCpu(d, img.width, img.height, { lut: null, lutMix: 0, effects: pixelEffects([thumbEffect(type)]), time })
  return d
}

export function effectThumb(img: ImageData, type: EffectType): string {
  return imageToUrl(effectPixels(img, type, 0.5), img.width, img.height)
}

export function filterThumb(img: ImageData, lut: Lut | null): string {
  const d = img.data.slice()
  if (lut) applyLookCpu(d, img.width, img.height, { lut, lutMix: 1, effects: [], time: 0 })
  return imageToUrl(d, img.width, img.height)
}
