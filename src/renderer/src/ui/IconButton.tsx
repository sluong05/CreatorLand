import type { ReactNode } from 'react'

interface Props {
  icon: ReactNode
  /** Shown as the tooltip and used as the accessible label. */
  label: string
  shortcut?: string
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  variant?: 'ghost' | 'primary'
  children?: ReactNode
  className?: string
}

/** Toolbar/panel icon button with a tooltip (label + optional shortcut). */
export function IconButton({ icon, label, shortcut, onClick, disabled, active, variant = 'ghost', children, className }: Props) {
  return (
    <button
      type="button"
      className={`icon-btn icon-btn--${variant}${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      data-tooltip={shortcut ? `${label}  ${shortcut}` : label}
    >
      {icon}
      {children}
    </button>
  )
}
