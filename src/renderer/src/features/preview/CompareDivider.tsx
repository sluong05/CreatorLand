/** Draggable divider of the before/after compare view (CO-018). Preview-only state, no undo entry. */
import { usePreviewSettings } from './previewSettings'

export function CompareDivider({ width }: { width: number }) {
  const split = usePreviewSettings((s) => s.compareSplit)
  const set = usePreviewSettings((s) => s.set)
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const wrap = (e.currentTarget as HTMLElement).closest('.preview__canvas-wrap')
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const move = (ev: PointerEvent) => set({ compareSplit: Math.min(1, Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width))) })
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <div className="compare-divider" data-testid="compare-divider" style={{ left: Math.round(split * width) }}>
      <span className="compare-divider__label compare-divider__label--before">Before</span>
      <span className="compare-divider__label compare-divider__label--after">After</span>
      <div
        className="compare-divider__handle"
        role="slider"
        aria-label="Before / after divider"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(split * 100)}
        tabIndex={0}
        data-testid="compare-handle"
        onPointerDown={onDown}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            set({ compareSplit: Math.min(1, Math.max(0, split + (e.key === 'ArrowLeft' ? -0.05 : 0.05))) })
          }
        }}
      />
    </div>
  )
}
