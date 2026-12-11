/**
 * Phone preview: the desktop's FrameRenderer.drawLive + playback clock, drawn
 * into a canvas fitted to the project's aspect ratio.
 */
import { useEffect, useRef, useState } from 'react'
import { FrameRenderer } from '@renderer/features/preview/render/frameRenderer'
import { playback } from '@renderer/features/preview/playback'
import { editorStore, useEditor } from '@renderer/state/editor'

/** Canvas pixels are capped so 4K projects stay smooth on a phone. */
const MAX_LONG_SIDE = 1280

export function Preview() {
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const settings = useEditor((s) => s.project.settings)
  const [box, setBox] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // CSS size fitted in the box; backing pixels = CSS × devicePixelRatio (capped).
  const aspect = settings.width / settings.height
  const cssW = Math.max(1, Math.floor(Math.min(box.w, box.h * aspect)))
  const cssH = Math.max(1, Math.floor(cssW / aspect))
  const dpr = window.devicePixelRatio || 1
  const long = Math.max(cssW, cssH) * dpr
  const k = long > MAX_LONG_SIDE ? MAX_LONG_SIDE / long : 1
  const pxW = Math.max(2, Math.round(cssW * dpr * k))
  const pxH = Math.max(2, Math.round(cssH * dpr * k))
  const scale = pxW / settings.width
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const dirtyRef = useRef(true)

  useEffect(() => {
    dirtyRef.current = true
  }, [pxW, pxH])

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { alpha: false })
    if (!canvas || !ctx) return
    const renderer = new FrameRenderer({ purpose: 'preview', onInvalidate: () => (dirtyRef.current = true) })
    const unsub = editorStore.subscribe((s, p) => {
      if (s.project !== p.project || s.playhead !== p.playhead) dirtyRef.current = true
      if (s.project.media !== p.project.media || s.project.clips !== p.project.clips) playback.prefetch(s.project)
    })
    playback.prefetch(editorStore.getState().project)
    let raf = 0
    const loop = () => {
      const t = playback.tick()
      if (dirtyRef.current || playback.playing) {
        dirtyRef.current = false
        renderer.drawLive(ctx, editorStore.getState().project, t, scaleRef.current, playback.playing)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    // Test hook: read back a pixel of the preview (normalized coordinates).
    ;(window as unknown as { __clmPreview?: unknown }).__clmPreview = {
      pixelAt: (x: number, y: number) => Array.from(ctx.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data),
      size: () => [canvas.width, canvas.height],
      renderer
    }
    return () => {
      cancelAnimationFrame(raf)
      unsub()
      editorStore.getState().setPlaying(false)
      renderer.dispose()
    }
  }, [])

  return (
    <div className="m-preview" ref={boxRef}>
      <canvas ref={canvasRef} width={pxW} height={pxH} style={{ width: cssW, height: cssH }} data-testid="m-canvas" />
    </div>
  )
}
