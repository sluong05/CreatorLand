/**
 * Drag handle between two panels. Reports a new size for the panel it
 * controls; the parent clamps and stores it (see state/ui layout).
 */
import { useRef } from 'react'

interface Props {
  /** 'vertical' = a vertical bar resizing widths; 'horizontal' = a horizontal bar resizing heights. */
  direction: 'vertical' | 'horizontal'
  /** Current size of the controlled panel in px. */
  size: number
  min: number
  max: number
  /** +1 if dragging right/down grows the panel, -1 if it shrinks it. */
  sign: 1 | -1
  onResize(size: number): void
  label: string
}

export function Resizer({ direction, size, min, max, sign, onResize, label }: Props) {
  const start = useRef<{ pos: number; size: number } | null>(null)
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    start.current = { pos: direction === 'vertical' ? e.clientX : e.clientY, size }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!start.current) return
    const pos = direction === 'vertical' ? e.clientX : e.clientY
    const next = start.current.size + sign * (pos - start.current.pos)
    onResize(Math.round(Math.min(max, Math.max(min, next))))
  }
  const end = () => (start.current = null)
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 50 : 10
    const grow = direction === 'vertical' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowDown', 'ArrowUp']
    if (e.key === grow[0]) onResize(Math.min(max, Math.max(min, size + sign * step)))
    else if (e.key === grow[1]) onResize(Math.min(max, Math.max(min, size - sign * step)))
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div
      className={`resizer resizer--${direction}`}
      role="separator"
      aria-orientation={direction}
      aria-label={label}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
    />
  )
}
