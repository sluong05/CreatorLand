/** Shared building blocks for the content library tabs (category chips, cards, packs). */
import { useState } from 'react'

export function CategoryChips<T extends string>({ items, value, onChange }: { items: { id: T; label: string }[]; value: NoInfer<T> | 'all'; onChange(v: NoInfer<T> | 'all'): void }) {
  return (
    <div className="fx-chips" role="tablist">
      <button type="button" className={`fx-chip${value === 'all' ? ' is-active' : ''}`} onClick={() => onChange('all')}>
        All
      </button>
      {items.map((c) => (
        <button key={c.id} type="button" className={`fx-chip${value === c.id ? ' is-active' : ''}`} onClick={() => onChange(c.id)}>
          {c.label}
        </button>
      ))}
    </div>
  )
}

export function useCategory<T extends string>() {
  return useState<T | 'all'>('all')
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange(v: string): void; placeholder: string }) {
  return <input className="fx-search" type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} />
}

export function Card({
  title,
  thumb,
  onClick,
  active,
  testId,
  badge,
  onHover,
  thumbNode,
  drag,
  onContextMenu,
  children
}: {
  title: string
  thumb?: string
  onClick(): void
  active?: boolean
  testId?: string
  badge?: string
  /** Pointer entered (true) / left (false) the card: drives the live preview. */
  onHover?(on: boolean): void
  /** Replaces the image (e.g. an animated canvas while hovered). */
  thumbNode?: React.ReactNode
  /** Makes the card draggable onto the timeline (features/effects/assetDrag.ts). */
  drag?: { draggable: true; onDragStart(e: React.DragEvent): void; onDragEnd(): void }
  onContextMenu?(e: React.MouseEvent): void
  children?: React.ReactNode
}) {
  return (
    <button
      type="button"
      className={`fx-card${active ? ' is-active' : ''}`}
      onClick={onClick}
      onMouseEnter={onHover && (() => onHover(true))}
      onMouseLeave={onHover && (() => onHover(false))}
      data-testid={testId}
      title={title}
      {...drag}
      onContextMenu={onContextMenu}
    >
      <span className="fx-card__thumb">
        {thumbNode ?? (thumb ? <img src={thumb} alt="" draggable={false} /> : children)}
        {badge && <span className="fx-card__badge">{badge}</span>}
      </span>
      <span className="fx-card__name">{title}</span>
    </button>
  )
}
