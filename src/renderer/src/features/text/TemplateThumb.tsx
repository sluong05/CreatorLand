/**
 * Small live rendering of a template, drawn with the same text/shape code as
 * the preview. While `playing` (the card is hovered, TP-024) it plays the
 * template's animation in a loop, so intros/outros can be seen in the card.
 */
import { useEffect, useRef, useState } from 'react'
import { resolveFrame, type ResolvedFrame } from '@core/composition/resolve'
import { createProject } from '@core/model/factories'
import { insertTemplate, templateDuration, type GraphicTemplate } from '@core/text/templates'
import { secondsToUs } from '@core/model/time'
import type { Project } from '@core/model/types'
import { measureText } from '../preview/textLayout'
import { loadBundledFonts } from './bundledFonts'
import { drawShapeLayer, drawTextLayer } from './drawText'

const W = 1920
const H = 1080
/** Longest stretch a hovered card loops over. */
const MAX_LOOP = secondsToUs(3)

function frameBounds(frame: ResolvedFrame) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const L of frame.layers) {
    const pad = L.text?.background.enabled ? L.text.background.padding * L.text.fontSize * H : 0
    x0 = Math.min(x0, L.box.cx - Math.abs(L.box.width) / 2 - pad)
    x1 = Math.max(x1, L.box.cx + Math.abs(L.box.width) / 2 + pad)
    y0 = Math.min(y0, L.box.cy - Math.abs(L.box.height) / 2 - pad)
    y1 = Math.max(y1, L.box.cy + Math.abs(L.box.height) / 2 + pad)
  }
  const zoom = Number.isFinite(x0) ? Math.max(1, Math.min(3, (W * 0.85) / (x1 - x0), (H * 0.85) / (y1 - y0))) : 1
  return { zoom, fx: Number.isFinite(x0) ? (x0 + x1) / 2 : W / 2, fy: Number.isFinite(y0) ? (y0 + y1) / 2 : H / 2 }
}

function draw(canvas: HTMLCanvasElement, c: CanvasRenderingContext2D, frame: ResolvedFrame, view: { zoom: number; fx: number; fy: number }) {
  const scale = (canvas.width / W) * view.zoom
  c.setTransform(1, 0, 0, 1, 0, 0)
  const g = c.createLinearGradient(0, 0, canvas.width, canvas.height)
  g.addColorStop(0, '#2b3442')
  g.addColorStop(1, '#151a21')
  c.fillStyle = g
  c.fillRect(0, 0, canvas.width, canvas.height)
  for (const L of frame.layers) {
    c.save()
    c.translate(canvas.width / 2, canvas.height / 2)
    c.scale(scale, scale)
    c.translate(-view.fx, -view.fy)
    c.globalAlpha = Math.max(0, Math.min(1, L.opacity))
    c.translate(L.box.cx, L.box.cy)
    c.rotate((L.box.rotation * Math.PI) / 180)
    c.scale(L.box.flipH ? -1 : 1, L.box.flipV ? -1 : 1)
    if (L.type === 'text') drawTextLayer(c, L, H)
    else if (L.type === 'shape') drawShapeLayer(c, L, H)
    c.restore()
  }
}

export function TemplateThumb({ template, width = 160, playing = false, stillAt }: { template: GraphicTemplate; width?: number; playing?: boolean; /** Time of the still frame (default: once intros settled). */ stillAt?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  // Redraw once the bundled fonts have loaded (templates use them).
  const [fontsReady, setFontsReady] = useState(false)
  useEffect(() => {
    let alive = true
    void loadBundledFonts().then(() => alive && setFontsReady(true))
    return () => {
      alive = false
    }
  }, [])
  useEffect(() => {
    const canvas = ref.current
    const c = canvas?.getContext('2d')
    if (!canvas || !c) return
    let p: Project
    try {
      p = createProject('thumb', { width: W, height: H })
      insertTemplate(p, template, 0)
    } catch {
      return
    }
    const dur = templateDuration(template)
    // Framing from a moment after the intro animations have settled.
    const settled = Math.min(dur - 1, secondsToUs(1.5))
    const settledFrame = resolveFrame(p, settled, { measureText })
    const view = frameBounds(settledFrame)
    if (!playing) {
      draw(canvas, c, stillAt === undefined ? settledFrame : resolveFrame(p, Math.max(0, Math.min(dur - 1, stillAt)), { measureText }), view)
      return
    }
    // Loop the start (intro) and, for short templates, the outro too.
    const span = Math.max(1, Math.min(dur, MAX_LOOP))
    const t0 = performance.now()
    let raf = 0
    let last = -1
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (now - last < 1000 / 30) return
      last = now
      const t = Math.min(dur - 1, Math.round(((now - t0) * 1000) % (span + secondsToUs(0.4))))
      draw(canvas, c, resolveFrame(p, Math.max(0, t), { measureText }), view)
    }
    raf = requestAnimationFrame(loop)
    canvas.dataset.playing = '1'
    return () => {
      cancelAnimationFrame(raf)
      delete canvas.dataset.playing
    }
  }, [template, playing, stillAt, fontsReady])
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  return <canvas ref={ref} className="template-thumb" width={Math.round(width * dpr)} height={Math.round(((width * H) / W) * dpr)} style={{ width, height: (width * H) / W }} aria-hidden data-testid="template-thumb" />
}
