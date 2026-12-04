/**
 * One global tooltip for every element with `data-tooltip`. Appears after a
 * short hover delay, positioned below (or above, near the bottom edge).
 */
import { useEffect, useState } from 'react'

export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; above: boolean } | null>(null)
  useEffect(() => {
    let timer: number | undefined
    let current: HTMLElement | null = null
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-tooltip]') ?? null
      if (el === current) return
      current = el
      window.clearTimeout(timer)
      setTip(null)
      if (!el) return
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect()
        const above = r.bottom + 40 > window.innerHeight
        setTip({ text: el.dataset.tooltip ?? '', x: r.left + r.width / 2, y: above ? r.top - 6 : r.bottom + 6, above })
      }, 450)
    }
    const hide = () => {
      window.clearTimeout(timer)
      current = null
      setTip(null)
    }
    document.addEventListener('mouseover', over)
    document.addEventListener('mousedown', hide)
    window.addEventListener('blur', hide)
    return () => {
      document.removeEventListener('mouseover', over)
      document.removeEventListener('mousedown', hide)
      window.removeEventListener('blur', hide)
    }
  }, [])
  if (!tip) return null
  return (
    <div className={`tooltip${tip.above ? ' tooltip--above' : ''}`} style={{ left: tip.x, top: tip.y }} role="tooltip">
      {tip.text}
    </div>
  )
}
