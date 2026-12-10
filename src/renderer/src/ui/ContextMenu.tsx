/**
 * Right-click context menus. Call `openContextMenu(event, items)` from any
 * onContextMenu handler; <ContextMenuLayer/> (mounted once in App) renders it.
 *
 * Keyboard (KB-054): the first item is focused on open; ↑/↓ (and Home/End)
 * move between items, → or Return opens a submenu, ← or Esc closes it,
 * Return/Space runs the focused item, Esc at the top closes the menu. While a
 * menu is open these keys never reach the editor's shortcuts.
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
    menuItems(ref.current)[0]?.focus({ preventScroll: true })
  }, [menu])
  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => {
      if (e.type === 'mousedown' && ref.current?.contains(e.target as Node)) return
      closeContextMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      const root = ref.current
      if (!root) return
      if (!menuKeyboard(root, e)) {
        // Any other key (a shortcut, typing) dismisses the menu and does its usual thing.
        if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) closeContextMenu()
        return
      }
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('keydown', onKey, true)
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

/** Enabled items of one menu level (submenu parents included, their children not). */
function menuItems(menu: Element): HTMLButtonElement[] {
  const out: HTMLButtonElement[] = []
  for (const ch of Array.from(menu.children)) {
    const btn = ch.matches('[role="menuitem"]') ? ch : ch.classList.contains('context-menu__parent') ? ch.querySelector(':scope > [role="menuitem"]') : null
    if (btn instanceof HTMLButtonElement && !btn.disabled) out.push(btn)
  }
  return out
}

/** Handle a navigation key for the open menu rooted at `root`. Returns false for keys it doesn't use. */
function menuKeyboard(root: HTMLElement, e: KeyboardEvent): boolean {
  const keys = ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' ', 'Escape', 'Tab']
  if (!keys.includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return false
  const active = document.activeElement
  const current = active instanceof HTMLButtonElement && root.contains(active) && active.getAttribute('role') === 'menuitem' ? active : null
  if (!current) {
    if (e.key === 'Escape') closeContextMenu()
    else {
      const list = menuItems(root)
      ;(e.key === 'ArrowUp' || e.key === 'End' ? list[list.length - 1] : list[0])?.focus()
    }
    return true
  }
  const level = current.closest('[role="menu"]')!
  const list = menuItems(level)
  const i = list.indexOf(current)
  const isSub = level !== root
  const openSub = () => {
    if (current.getAttribute('aria-expanded') !== 'true') current.click()
    // The submenu renders on the next frame; focus its first item then.
    requestAnimationFrame(() => {
      const sub = current.parentElement?.querySelector(':scope > [role="menu"]')
      if (sub) menuItems(sub)[0]?.focus()
    })
  }
  const closeSub = () => {
    const parentBtn = level.parentElement?.querySelector(':scope > [role="menuitem"]')
    if (parentBtn instanceof HTMLButtonElement) {
      if (parentBtn.getAttribute('aria-expanded') === 'true') parentBtn.click()
      parentBtn.focus()
    }
  }
  switch (e.key) {
    case 'ArrowDown':
    case 'Tab':
      list[(i + (e.shiftKey && e.key === 'Tab' ? -1 : 1) + list.length) % list.length]?.focus()
      break
    case 'ArrowUp':
      list[(i - 1 + list.length) % list.length]?.focus()
      break
    case 'Home':
      list[0]?.focus()
      break
    case 'End':
      list[list.length - 1]?.focus()
      break
    case 'ArrowRight':
      if (current.getAttribute('aria-haspopup') === 'menu') openSub()
      break
    case 'Enter':
    case ' ':
      if (current.getAttribute('aria-haspopup') === 'menu') openSub()
      else current.click()
      break
    case 'ArrowLeft':
      if (isSub) closeSub()
      break
    case 'Escape':
      if (isSub) closeSub()
      else closeContextMenu()
      break
  }
  return true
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
