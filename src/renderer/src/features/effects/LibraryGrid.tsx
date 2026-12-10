/** Shared building blocks for the content library tabs (category chips, cards, packs). */
import { useState } from 'react'
import { Star } from 'lucide-react'
import { filterByChip, type LibraryKind } from '@core/library/userLibrary'
import { toggleFavoriteItem, useIsFavorite, useUserLibrary } from '../../state/userLibrary'

/** The "Favourites" and "Recent" chips every library tab has (TP-010, TP-011). */
export type LibraryChip = 'favorites' | 'recent'
export const isLibraryChip = (v: string): v is LibraryChip => v === 'favorites' || v === 'recent'

export function CategoryChips<T extends string>({ items, value, onChange, library }: { items: { id: T; label: string }[]; value: NoInfer<T> | 'all' | LibraryChip; onChange(v: NoInfer<T> | 'all' | LibraryChip): void; library?: LibraryKind }) {
  const chip = (id: NoInfer<T> | 'all' | LibraryChip, label: React.ReactNode, testId?: string) => (
    <button key={id} type="button" className={`fx-chip${value === id ? ' is-active' : ''}`} onClick={() => onChange(id)} data-testid={testId} aria-pressed={value === id}>
      {label}
    </button>
  )
  return (
    <div className="fx-chips" role="tablist">
      {chip('all', 'All')}
      {library && chip('favorites', <><Star size={11} className="fx-chip__star" /> Favourites</>, `chip-favorites-${library}`)}
      {library && chip('recent', 'Recent', `chip-recent-${library}`)}
      {items.map((c) => chip(c.id, c.label))}
    </div>
  )
}

export function useCategory<T extends string>() {
  return useState<T | 'all' | LibraryChip>('all')
}

/**
 * Items for the chosen chip: favourites / recents of `kind` (recents most
 * recent first), else `inCategory`. `matches` (search) applies to all.
 */
export function useChipItems<T>(all: readonly T[], chip: string, kind: LibraryKind, keyOf: (t: T) => string, inCategory: (t: T) => boolean, matches: (t: T) => boolean = () => true): T[] {
  const lib = useUserLibrary((s) => s.lib)
  if (isLibraryChip(chip)) return filterByChip(all.filter(matches), keyOf, chip, lib, kind)
  return all.filter((t) => inCategory(t) && matches(t))
}

/** Hint shown when the Favourites / Recent chip has nothing to list. */
export function ChipEmpty({ chip, count }: { chip: string; count: number }) {
  if (count || !isLibraryChip(chip)) return null
  return (
    <p className="fx-hint" data-testid="library-chip-empty">
      {chip === 'favorites' ? 'No favourites yet. Hover an item and click its star, or right-click it and choose Add to favourites.' : 'Items you use appear here, most recent first.'}
    </p>
  )
}

/** The star toggle on a library card (a span: cards are buttons). */
export function FavoriteStar({ kind, id, name }: { kind: LibraryKind; id: string; name: string }) {
  const on = useIsFavorite(kind, id)
  return (
    <span
      role="button"
      tabIndex={-1}
      className={`fx-fav${on ? ' is-on' : ''}`}
      aria-label={on ? `Remove ${name} from favourites` : `Add ${name} to favourites`}
      aria-pressed={on}
      data-testid={`fav-${kind}-${id}`}
      data-tooltip={on ? 'Remove from favourites' : 'Add to favourites'}
      onClick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        toggleFavoriteItem(kind, id)
      }}
      onMouseDown={(e) => e.stopPropagation()}
      draggable={false}
    >
      <Star size={12} fill={on ? 'currentColor' : 'none'} />
    </span>
  )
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
  fav,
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
  /** Shows the favourite star for this item. */
  fav?: { kind: LibraryKind; id: string }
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
        {thumbNode ?? (thumb ? <img src={thumb} alt="" draggable={false} loading="lazy" /> : children)}
        {badge && <span className="fx-card__badge">{badge}</span>}
        {fav && <FavoriteStar kind={fav.kind} id={fav.id} name={title} />}
      </span>
      <span className="fx-card__name">{title}</span>
    </button>
  )
}
