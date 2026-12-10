/** Small live rendering of a template, drawn with the same text/shape code as the preview. */
import { useEffect, useRef, useState } from 'react'
import { resolveFrame } from '@core/composition/resolve'
import { createProject } from '@core/model/factories'
import { insertTemplate, templateDuration, type GraphicTemplate } from '@core/text/templates'
import { secondsToUs } from '@core/model/time'
import { measureText } from '../preview/textLayout'
import { loadBundledFonts } from './bundledFonts'
import { drawShapeLayer, drawTextLayer } from './drawText'

const W = 1920
const H = 1080

export function TemplateThumb({ template, width = 160 }: { template: GraphicTemplate; width?: number }) {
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
    const p = createProject('thumb', { width: W, height: H })
    try {
      insertTemplate(p, template, 0)
    } catch {
      return
    }
    // A moment after the intro animations have settled.
    const t = Math.min(templateDuration(template) - 1, secondsToUs(1.5))
    const frame = resolveFrame(p, t, { measureText })
    // Zoom onto the template's content so small graphics (lower thirds, scoreboards) stay legible.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const L of frame.layers) {
      const pad = L.text?.background.enabled ? L.text.background.padding * L.text.fontSize * H : 0
      x0 = Math.min(x0, L.box.cx - Math.abs(L.box.width) / 2 - pad)
      x1 = Math.max(x1, L.box.cx + Math.abs(L.box.width) / 2 + pad)
      y0 = Math.min(y0, L.box.cy - Math.abs(L.box.height) / 2 - pad)
      y1 = Math.max(y1, L.box.cy + Math.abs(L.box.height) / 2 + pad)
    }
    const zoom = Number.isFinite(x0) ? Math.max(1, Math.min(3, (W * 0.85) / (x1 - x0), (H * 0.85) / (y1 - y0))) : 1
    const fx = Number.isFinite(x0) ? (x0 + x1) / 2 : W / 2
    const fy = Number.isFinite(y0) ? (y0 + y1) / 2 : H / 2
    const scale = (canvas.width / W) * zoom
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
      c.translate(-fx, -fy)
      c.globalAlpha = L.opacity
      c.translate(L.box.cx, L.box.cy)
      c.rotate((L.box.rotation * Math.PI) / 180)
      c.scale(L.box.flipH ? -1 : 1, L.box.flipV ? -1 : 1)
      if (L.type === 'text') drawTextLayer(c, L, H)
      else if (L.type === 'shape') drawShapeLayer(c, L, H)
      c.restore()
    }
  }, [template, fontsReady])
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  return <canvas ref={ref} className="template-thumb" width={Math.round(width * dpr)} height={Math.round(((width * H) / W) * dpr)} style={{ width, height: (width * H) / W }} aria-hidden />
}
