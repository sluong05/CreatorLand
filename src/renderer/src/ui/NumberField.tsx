/**
 * Numeric input with drag-to-scrub on its label. Commits on blur/Enter.
 * `onChange(value, gestureKey)` — the gestureKey is stable for one scrub so the
 * caller can pass it as the store's mergeKey (one undo step per scrub).
 */
import { useEffect, useRef, useState } from 'react'

interface Props {
  label: string
  value: number
  onChange(value: number, gestureKey: string): void
  step?: number
  min?: number
  max?: number
  precision?: number
  suffix?: string
  /** Displayed = value * displayScale (e.g. 100 for percentages). */
  displayScale?: number
  /** Multi-selection whose values differ: shows "—" until a value is typed or scrubbed. */
  mixed?: boolean
}

let gestureSeq = 0

export function NumberField({ label, value, onChange, step = 1, min = -Infinity, max = Infinity, precision = 0, suffix, displayScale = 1, mixed = false }: Props) {
  const shown = mixed ? '—' : (value * displayScale).toFixed(precision)
  const [text, setText] = useState(shown)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(shown)
  }, [shown])
  const clampV = (v: number) => Math.min(max, Math.max(min, v))
  const commit = () => {
    const n = Number(text)
    if (Number.isFinite(n)) onChange(clampV(n / displayScale), `num-${++gestureSeq}`)
    else setText(shown)
  }
  const scrub = (e: React.PointerEvent) => {
    const startX = e.clientX
    const start = value * displayScale
    const key = `scrub-${++gestureSeq}`
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX
      const v = start + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : 1)
      onChange(clampV(v / displayScale), key)
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  return (
    <label className="num-field">
      <span className="num-field__label" onPointerDown={scrub} title="Drag to adjust">
        {label}
      </span>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        onFocus={(e) => {
          focused.current = true
          e.currentTarget.select()
        }}
        onBlur={() => {
          focused.current = false
          commit()
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setText(shown)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
      {suffix && <span className="num-field__suffix">{suffix}</span>}
    </label>
  )
}
