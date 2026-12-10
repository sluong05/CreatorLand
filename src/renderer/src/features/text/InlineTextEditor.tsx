/**
 * Edit a title straight on the preview (TX-003): a textarea laid over the text
 * layer's box (inside the canvas overlay SVG, so it follows the layer's
 * position, scale and rotation). The canvas keeps drawing the real text under
 * a transparent textarea, so what you see is what exports; the textarea only
 * provides the caret and selection. The whole editing session is one undo step.
 */
import { textCaseOf } from '@core/text/layout'
import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import type { VisualLayer } from '@core/composition/resolve'
import { setTextContent } from '@core/text/words'
import { editorStore } from '../../state/editor'
import { fontString } from '../preview/textLayout'

let session = 0

/** Which text clip is being edited on the canvas (null = none). */
export const useInlineTextEdit = create<{ clipId: string | null; key: string; start(id: string): void; stop(): void }>()((set) => ({
  clipId: null,
  key: '',
  start: (clipId) => set({ clipId, key: `inline-text-${++session}` }),
  stop: () => set({ clipId: null, key: '' })
}))

export function InlineTextEditor({ layer, canvasHeight }: { layer: VisualLayer; canvasHeight: number }) {
  const t = layer.text
  const clip = editorStore.getState().project.clips[layer.clipId]
  const key = useInlineTextEdit((s) => s.key)
  const stop = useInlineTextEdit((s) => s.stop)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.select()
  }, [])
  if (!t || clip?.type !== 'text') return null
  const b = layer.box
  // The layer box is the measured text block scaled by the transform: scale the font the same way.
  const sy = layer.sourceHeight > 0 ? Math.abs(b.height) / layer.sourceHeight : 1
  const sx = layer.sourceWidth > 0 ? Math.abs(b.width) / layer.sourceWidth : 1
  const px = t.fontSize * canvasHeight
  const pad = px * 0.6
  const w = Math.abs(b.width) / sx + pad * 2
  const h = Math.abs(b.height) / sy + pad * 2
  const commit = (value: string) =>
    editorStore.getState().apply(
      'Edit text',
      (p) => {
        const c = p.clips[layer.clipId]
        if (c?.type !== 'text') return
        setTextContent(c, value)
        c.name = value.slice(0, 40) || 'Text'
      },
      { mergeKey: key }
    )
  return (
    <foreignObject
      x={b.cx - w / 2}
      y={b.cy - h / 2}
      width={w}
      height={h}
      transform={`rotate(${b.rotation} ${b.cx} ${b.cy}) translate(${b.cx} ${b.cy}) scale(${sx * (b.flipH ? -1 : 1)} ${sy * (b.flipV ? -1 : 1)}) translate(${-b.cx} ${-b.cy})`}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <textarea
        ref={ref}
        className="canvas-text-editor"
        data-testid="canvas-text-editor"
        aria-label="Edit text on canvas"
        spellCheck={false}
        value={clip.text.content}
        style={{
          left: 0,
          top: 0,
          width: w,
          height: h,
          padding: pad,
          boxSizing: 'border-box',
          font: fontString(t, px),
          letterSpacing: `${t.letterSpacing * px}px`,
          lineHeight: `${px * t.lineHeight}px`,
          textAlign: t.align,
          textTransform: ({ upper: 'uppercase', lower: 'lowercase', title: 'capitalize', none: 'none' } as const)[textCaseOf(t)],
          color: 'transparent',
          whiteSpace: t.wrapWidth ? 'pre-wrap' : 'pre'
        }}
        onChange={(e) => commit(e.target.value)}
        onBlur={stop}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
            e.preventDefault()
            stop()
          }
        }}
      />
    </foreignObject>
  )
}
