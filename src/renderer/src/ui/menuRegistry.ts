/**
 * Extensible context menus: a menu is a list of SECTIONS, each a function
 * that returns the items it offers for the right-clicked thing (or none).
 * Sections are joined with separators, sorted by `order`. Features add their
 * own entries with `registry.register(id, build, order)` instead of editing
 * the menu's code (e.g. "Copy attributes / Paste attributes" on clips).
 */
import type { MenuEntry } from './ContextMenu'

export interface MenuSection<Ctx> {
  id: string
  /** Lower comes first. Built-in sections use multiples of 10. */
  order: number
  build(ctx: Ctx): MenuEntry[]
}

export interface MenuRegistry<Ctx> {
  /** Add (or replace, by id) a section. Returns a function that removes it. */
  register(id: string, build: (ctx: Ctx) => MenuEntry[], order?: number): () => void
  /** The full menu for `ctx`: non-empty sections in order, separated. */
  items(ctx: Ctx): MenuEntry[]
  sections(): readonly MenuSection<Ctx>[]
}

export function createMenuRegistry<Ctx>(): MenuRegistry<Ctx> {
  let list: MenuSection<Ctx>[] = []
  return {
    register(id, build, order = (list.length + 1) * 10) {
      list = [...list.filter((s) => s.id !== id), { id, order, build }].sort((a, b) => a.order - b.order)
      return () => {
        list = list.filter((s) => s.id !== id)
      }
    },
    items(ctx) {
      const out: MenuEntry[] = []
      for (const s of list) {
        const entries = s.build(ctx).filter((e, i, arr) => e !== 'separator' || (i > 0 && arr[i - 1] !== 'separator'))
        if (!entries.length) continue
        if (out.length) out.push('separator')
        out.push(...entries)
      }
      return out
    },
    sections: () => list
  }
}
