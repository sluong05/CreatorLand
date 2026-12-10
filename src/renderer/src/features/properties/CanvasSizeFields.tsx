/** Project canvas size: aspect preset (incl. Original) and custom width × height (VE-020, VE-021, PM-016). */
import { useEffect, useRef } from 'react'
import { ASPECT_MENU, MAX_CANVAS_SIDE, MIN_CANVAS_SIDE, applyAspect, setCanvasSize } from '@core/composition/canvasSize'
import type { AspectPreset, Project } from '@core/model/types'
import { editorStore } from '../../state/editor'
import { toast } from '../../state/ui'
import { NumberField } from '../../ui/NumberField'

/** Fired (on window) to focus the width field, e.g. after "Custom…" in the player's ratio menu. */
export const CANVAS_SIZE_FOCUS_EVENT = 'creatorland:canvas-size-focus'

function run(label: string, fn: (p: Project) => void, mergeKey?: string): void {
  const r = editorStore.getState().apply(label, fn, mergeKey ? { mergeKey } : undefined)
  if (!r.ok) toast(r.error, 'error')
}

export function CanvasSizeFields({ project }: { project: Project }) {
  const { width, height, aspectPreset } = project.settings
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const focus = () => {
      const input = box.current?.querySelector('input')
      input?.focus()
      box.current?.scrollIntoView({ block: 'nearest' })
    }
    window.addEventListener(CANVAS_SIZE_FOCUS_EVENT, focus)
    return () => window.removeEventListener(CANVAS_SIZE_FOCUS_EVENT, focus)
  }, [])
  return (
    <>
      <span>Ratio</span>
      <span>
        <select
          value={aspectPreset}
          aria-label="Canvas aspect ratio"
          data-testid="canvas-aspect"
          onChange={(e) => {
            const v = e.target.value as AspectPreset | 'original'
            if (v === 'custom') return box.current?.querySelector('input')?.focus()
            run(v === 'original' ? 'Aspect ratio: original' : `Aspect ratio ${v}`, (p) => applyAspect(p, v))
          }}
        >
          <option value="original">Original (first clip)</option>
          {ASPECT_MENU.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
          <option value="custom">Custom</option>
        </select>
      </span>
      <span>Size</span>
      <span className="canvas-size" ref={box} data-testid="canvas-size">
        <NumberField label="W" value={width} min={MIN_CANVAS_SIDE} max={MAX_CANVAS_SIDE} step={2} onChange={(v, k) => run('Canvas size', (p) => setCanvasSize(p, v, p.settings.height), k)} />
        <NumberField label="H" value={height} min={MIN_CANVAS_SIDE} max={MAX_CANVAS_SIDE} step={2} onChange={(v, k) => run('Canvas size', (p) => setCanvasSize(p, p.settings.width, v), k)} />
      </span>
    </>
  )
}
