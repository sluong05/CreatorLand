/**
 * Preview thumbnails for effect and filter cards: a small built-in sample
 * scene run through the same CPU look code the renderer uses, so a card shows
 * what the effect really does. Cached as data URLs.
 */
import { applyLookCpu, pixelEffects } from '@core/effects/look'
import { createEffect } from '@core/effects/catalog'
import type { Lut } from '@core/effects/lut'
import type { EffectType } from '@core/model/types'

const W = 128
const H = 72
let base: ImageData | null = null
const cache = new Map<string, string>()

function sample(): ImageData {
  if (base) return base
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d', { willReadFrequently: true })!
  const sky = g.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, '#3a7bd5')
  sky.addColorStop(0.6, '#f6b26b')
  sky.addColorStop(1, '#e06666')
  g.fillStyle = sky
  g.fillRect(0, 0, W, H)
  g.fillStyle = '#ffe599'
  g.beginPath()
  g.arc(88, 34, 12, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#38761d'
  g.beginPath()
  g.moveTo(0, 56)
  g.quadraticCurveTo(30, 38, 64, 54)
  g.quadraticCurveTo(96, 66, 128, 48)
  g.lineTo(128, 72)
  g.lineTo(0, 72)
  g.fill()
  g.fillStyle = '#274e13'
  g.fillRect(20, 40, 5, 20)
  g.beginPath()
  g.arc(22, 38, 9, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#ffffff'
  g.fillRect(52, 44, 10, 14)
  g.fillStyle = '#cc0000'
  g.beginPath()
  g.moveTo(50, 44)
  g.lineTo(57, 37)
  g.lineTo(64, 44)
  g.fill()
  base = g.getImageData(0, 0, W, H)
  return base
}

function toUrl(data: Uint8ClampedArray): string {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0)
  return c.toDataURL('image/png')
}

export function effectThumb(type: EffectType): string {
  const key = `fx:${type}`
  const hit = cache.get(key)
  if (hit) return hit
  const d = sample().data.slice()
  const e = createEffect(type)
  if ('amount' in e.params && (type === 'glitch' || type === 'tv-static')) e.params.amount = 0.8
  applyLookCpu(d, W, H, { lut: null, lutMix: 0, effects: pixelEffects([e]), time: 0.5 })
  const url = toUrl(d)
  cache.set(key, url)
  return url
}

export function filterThumb(key: string, lut: Lut | null): string {
  const hit = cache.get(`lut:${key}`)
  if (hit) return hit
  const d = sample().data.slice()
  if (lut) applyLookCpu(d, W, H, { lut, lutMix: 1, effects: [], time: 0 })
  const url = toUrl(d)
  cache.set(`lut:${key}`, url)
  return url
}

export function sampleThumb(): string {
  return filterThumb('none', null)
}
