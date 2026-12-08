/** Hover handling + animated thumbnails shared by the effect and filter cards. */
import { useEffect, useRef, useState } from 'react'
import { effectMotion } from '@core/effects/animations'
import type { EffectType, Id, Project } from '@core/model/types'
import { clearHoverPreview, setHoverPreview, targetClipIds } from './hoverPreview'
import { TH, TW, type ThumbSource } from './liveThumbs'
import { effectPixels, thumbEffect } from './thumbs'

/** Pause before a hovered card takes over the viewer, so sweeping across the grid doesn't flicker. */
const HOVER_DELAY = 120

/**
 * Hover state for one card. While hovered (after a short delay) the viewer
 * shows `recipe` applied to the target clips; leaving or clicking ends it.
 */
export function useHoverPreview(key: string, recipe: (p: Project, ids: Id[]) => void, animate: boolean) {
  const [hovered, setHovered] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    clearHoverPreview(key)
  }
  useEffect(() => stop, []) // eslint-disable-line react-hooks/exhaustive-deps
  const onHover = (on: boolean) => {
    setHovered(on)
    if (!on) return stop()
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      const ids = targetClipIds()
      if (!ids.length) return
      setHoverPreview({ key, clipIds: ids, animate, recipe: (p) => recipe(p, ids) })
    }, HOVER_DELAY)
  }
  return { hovered, onHover, stop }
}

/**
 * Animated card preview for moving effects: pixel effects re-run on the
 * source frame with an advancing clock; camera motion effects move the frame
 * the way the resolver will.
 */
export function AnimatedThumb({ src, type, transform }: { src: ThumbSource; type: EffectType; transform: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const g = ref.current?.getContext('2d')
    if (!g) return
    const img = src.image
    const still = document.createElement('canvas')
    still.width = img.width
    still.height = img.height
    still.getContext('2d')!.putImageData(img, 0, 0)
    const fx = [thumbEffect(type)]
    const frame = new ImageData(img.width, img.height)
    let raf = 0
    let last = 0
    const t0 = performance.now()
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (now - last < 1000 / 30) return
      last = now
      const t = (now - t0) / 1000
      if (transform) {
        const m = effectMotion(fx, t)
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.fillStyle = '#000'
        g.fillRect(0, 0, TW, TH)
        g.translate(TW / 2 + m.dx * TW, TH / 2 + m.dy * TH)
        g.rotate((m.rotation * Math.PI) / 180)
        g.scale(m.scale, m.scale)
        g.drawImage(still, -TW / 2, -TH / 2)
      } else {
        frame.data.set(effectPixels(img, type, t))
        g.putImageData(frame, 0, 0)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [src, type, transform])
  return <canvas ref={ref} width={TW} height={TH} data-testid="fx-card-live" />
}
