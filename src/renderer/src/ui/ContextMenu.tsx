/**
 * Right-click context menus. Call `openContextMenu(event, items)` from any
 * onContextMenu handler; <ContextMenuLayer/> (mounted once in App) renders it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'

export interface MenuItem {
  label: string
  shortcut?: string
  disabled?: boolean
  danger?: boolean
  onSelect?: () => void
  /** Nested items, shown to the side on hover (e.g. Speed > 0.5×, 1×, 2×). */
  submenu?: MenuEntry[]
  /** For tests: data-testid on the item. */
  testId?: string
}
export type MenuEntry = MenuItem | 'separator'

const useMenu = create<{ menu: { x: number; y: number; items: MenuEntry[] } | null }>()(() => ({ menu: null }))

export function openContextMenu(e: React.MouseEvent | MouseEvent, items: MenuEntry[]): void {
  e.preventDefault()
  e.stopPropagation()
  useMenu.setState({ menu: { x: e.clientX, y: e.clientY, items } })
}

export function closeContextMenu(): void {
  useMenu.setState({ menu: null })
}

export function ContextMenuLayer() {
  const menu = useMenu((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  useLayoutEffect(() => {
    if (!menu || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    setPos({ x: Math.min(menu.x, window.innerWidth - r.width - 4), y: Math.min(menu.y, window.innerHeight - r.height - 4) })
  }, [menu])
  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e.type === 'mousedown' && ref.current?.contains(e.target as Node)) return
      closeContextMenu()
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', close, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', close, true)
      window.removeEventListener('blur', close)
    }
  }, [menu])
  if (!menu) return null
  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu">
      <MenuItems items={menu.items} />
    </div>
  )
}

function MenuItems({ items }: { items: MenuEntry[] }) {
  const [openSub, setOpenSub] = useState<number | null>(null)
  return (
    <>
      {items.map((item, i) =>
        item === 'separator' ? (
          <div key={i} className="context-menu__sep" />
        ) : item.submenu ? (
          <div key={i} className="context-menu__parent" onMouseEnter={() => setOpenSub(i)} onMouseLeave={() => setOpenSub((o) => (o === i ? null : o))}>
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSub === i}
              className={`context-menu__item${openSub === i ? ' is-open' : ''}`}
              disabled={item.disabled}
              data-testid={item.testId}
              onClick={() => setOpenSub((o) => (o === i ? null : i))}
            >
              <span>{item.label}</span>
              <span className="context-menu__shortcut">›</span>
            </button>
            {openSub === i && !item.disabled && (
              <div className="context-menu context-menu--sub" role="menu">
                <MenuItems items={item.submenu} />
              </div>
            )}
          </div>
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={`context-menu__item${item.danger ? ' is-danger' : ''}`}
            disabled={item.disabled}
            data-testid={item.testId}
            onMouseEnter={() => setOpenSub(null)}
            onClick={() => {
              closeContextMenu()
              item.onSelect?.()
            }}
          >
            <span>{item.label}</span>
            {item.shortcut && <span className="context-menu__shortcut">{item.shortcut}</span>}
          </button>
        )
      )}
    </>
  )
}
