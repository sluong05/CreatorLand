/**
 * Font picker (TX-005): a search box over the installed families with starred
 * favourites and recently used fonts on top. The list is windowed (only the
 * visible rows are rendered) so hundreds of fonts stay fast; each name is shown
 * in its own face.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Star } from 'lucide-react'
import { fontSections } from '@core/text/fontSearch'
import { useFontPrefs } from './fontPrefs'

const ROW = 26
const VISIBLE_ROWS = 12

type Row = { kind: 'header'; label: string } | { kind: 'font'; font: string; section: string }

interface Props {
  value: string
  fonts: readonly string[]
  /** Brand-kit fonts, listed first. */
  brand?: readonly string[]
  /** Fonts bundled with the app, by style group; listed before the installed fonts. */
  groups?: readonly { label: string; fonts: readonly string[] }[]
  /** Licence file URL for the bundled fonts (kept on the trigger so the build ships it). */
  license?: string
  onChange(font: string): void
}

export function FontPicker({ value, fonts, brand = [], groups = [], license, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [scroll, setScroll] = useState(0)
  const favorites = useFontPrefs((s) => s.favorites)
  const recent = useFontPrefs((s) => s.recent)
  const toggleFavorite = useFontPrefs((s) => s.toggleFavorite)
  const used = useFontPrefs((s) => s.used)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const rows = useMemo<Row[]>(() => {
    const s = fontSections(fonts, query, favorites, recent, value)
    const out: Row[] = []
    const add = (label: string, items: string[]) => {
      if (!items.length) return
      out.push({ kind: 'header', label })
      for (const font of items) out.push({ kind: 'font', font, section: label })
    }
    const q = query.trim().toLowerCase()
    add('Brand fonts', brand.filter((f) => !q || f.toLowerCase().includes(q)))
    add('Favourites', s.favorites)
    add('Recent', s.recent)
    if (q || !groups.length) add(query ? 'Matches' : 'All fonts', s.all)
    else {
      const bundled = new Set(groups.flatMap((g) => g.fonts))
      for (const g of groups) add(g.label, [...g.fonts])
      add('Installed fonts', s.all.filter((f) => !bundled.has(f)))
    }
    return out
  }, [fonts, brand, groups, query, favorites, recent, value])
  const sections = useMemo(() => {
    const m: [string, string[]][] = []
    for (const r of rows) {
      if (r.kind === 'header') m.push([r.label, []])
      else m[m.length - 1]?.[1].push(r.font)
    }
    return JSON.stringify(m)
  }, [rows])
  const fontRows = rows.map((r, i) => (r.kind === 'font' ? i : -1)).filter((i) => i >= 0)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  useEffect(() => {
    setActive(0)
    setScroll(0)
    if (list.current) list.current.scrollTop = 0
  }, [query, open])

  const pick = (font: string) => {
    onChange(font)
    used(font)
    setOpen(false)
    setQuery('')
  }

  const ensureVisible = (rowIndex: number) => {
    const el = list.current
    if (!el) return
    const top = rowIndex * ROW
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      setOpen(false)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.max(0, Math.min(fontRows.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)))
      setActive(next)
      ensureVisible(fontRows[next] ?? 0)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const r = rows[fontRows[active]]
      if (r?.kind === 'font') pick(r.font)
    }
  }

  const first = Math.max(0, Math.floor(scroll / ROW) - 4)
  const last = Math.min(rows.length, first + VISIBLE_ROWS + 8)
  const activeRow = fontRows[active]

  return (
    <div className="font-picker" ref={root}>
      <button
        type="button"
        className="font-picker__trigger"
        aria-label="Font"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid="font-family"
        data-value={value}
        data-license={license}
        style={{ fontFamily: `"${value}"` }}
        onClick={() => setOpen((o) => !o)}
      >
        <span>{value}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="font-picker__pop" onKeyDown={onKey}>
          <input
            autoFocus
            className="font-picker__search"
            placeholder={`Search ${fonts.length} fonts`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search fonts"
            data-testid="font-search"
          />
          <div
            className="font-picker__list"
            ref={list}
            role="listbox"
            aria-label="Fonts"
            data-count={fontRows.length}
            data-sections={sections}
            style={{ height: Math.min(rows.length, VISIBLE_ROWS) * ROW }}
            onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
          >
            <div style={{ height: rows.length * ROW, position: 'relative' }}>
              {rows.slice(first, last).map((r, k) => {
                const i = first + k
                const style = { position: 'absolute' as const, top: i * ROW, left: 0, right: 0, height: ROW }
                if (r.kind === 'header')
                  return (
                    <div key={`h-${r.label}`} className="font-picker__header" style={style}>
                      {r.label}
                    </div>
                  )
                const fav = favorites.includes(r.font)
                return (
                  <div
                    key={`${r.section}-${r.font}`}
                    role="option"
                    aria-selected={r.font === value}
                    className={`font-picker__row${i === activeRow ? ' is-active' : ''}${r.font === value ? ' is-current' : ''}`}
                    style={style}
                    data-testid="font-option"
                    data-font={r.font}
                    onMouseEnter={() => setActive(fontRows.indexOf(i))}
                    onClick={() => pick(r.font)}
                  >
                    <span className="font-picker__name" style={{ fontFamily: `"${r.font}"` }}>
                      {r.font}
                    </span>
                    <button
                      type="button"
                      className={`font-picker__star${fav ? ' is-on' : ''}`}
                      aria-label={fav ? `Remove ${r.font} from favourites` : `Add ${r.font} to favourites`}
                      aria-pressed={fav}
                      data-testid="font-favorite"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggleFavorite(r.font)
                      }}
                    >
                      <Star size={12} fill={fav ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
          {!fontRows.length && <p className="font-picker__empty">No font matches “{query}”</p>}
        </div>
      )}
    </div>
  )
}
