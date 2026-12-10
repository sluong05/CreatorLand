/**
 * A timecode you can click to type a time (UI-018): "HH:MM:SS:FF",
 * "MM:SS:FF", "MM:SS" or seconds ("5.5"). Enter commits (snapped to a frame),
 * Escape cancels; an invalid entry keeps the field open with an error tint.
 */
import { useEffect, useRef, useState } from 'react'
import { formatTimecode, parseTimecode, type Micros } from '@core/model/time'
import { toast } from '../state/ui'

export function TimecodeField({
  value,
  fps,
  onCommit,
  className,
  testId,
  label,
  openEvent
}: {
  value: Micros
  fps: number
  /** Return false (or throw) to keep editing. */
  onCommit(us: Micros): boolean | void
  className?: string
  testId?: string
  label: string
  /** Window event that switches the field to typing mode (Go to time command). */
  openEvent?: string
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const open = () => {
    setText(formatTimecode(value, fps))
    setBad(false)
    setEditing(true)
  }
  useEffect(() => {
    if (!openEvent) return
    const h = () => open()
    window.addEventListener(openEvent, h)
    return () => window.removeEventListener(openEvent, h)
  })
  useEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    }
  }, [editing])
  const commit = () => {
    const us = parseTimecode(text, fps)
    if (us === null) {
      setBad(true)
      toast('Type a time like 00:00:05:12, 1:30 or 5.5', 'error')
      return
    }
    let ok: boolean | void = true
    try {
      ok = onCommit(us)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error')
      ok = false
    }
    if (ok === false) {
      setBad(true)
      return
    }
    setEditing(false)
  }
  if (!editing)
    return (
      <span
        className={`timecode-display mono${className ? ` ${className}` : ''}`}
        role="button"
        tabIndex={0}
        data-testid={testId}
        data-tooltip={`${label}: click to type a time`}
        aria-label={`${label} ${formatTimecode(value, fps)}, click to type a time`}
        onClick={open}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            open()
          }
        }}
      >
        {formatTimecode(value, fps)}
      </span>
    )
  return (
    <input
      ref={input}
      className="timecode-input mono"
      style={bad ? { borderColor: 'var(--danger)' } : undefined}
      value={text}
      aria-label={label}
      aria-invalid={bad}
      data-testid={testId ? `${testId}-input` : undefined}
      onChange={(e) => {
        setText(e.target.value)
        setBad(false)
      }}
      onBlur={() => setEditing(false)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setEditing(false)
      }}
    />
  )
}
