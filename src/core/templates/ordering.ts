/**
 * User-chosen order of saved templates (TP-005): edit templates and text
 * templates carry an optional `order`; items without one follow, in the
 * list's own fallback order (e.g. by date).
 */

export interface Orderable {
  id: string
  order?: number
}

/** `list` in user order; ties (and unordered items) keep `fallback` order. */
export function inUserOrder<T extends Orderable>(list: readonly T[], fallback: (a: T, b: T) => number = () => 0): T[] {
  return [...list].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || fallback(a, b))
}

/**
 * Move `id` within `ordered` by `delta` places (±Infinity = to the start / end).
 * Returns every item's new `order` (0..n-1) where it changed; [] when nothing moves.
 */
export function moveInOrder<T extends Orderable>(ordered: readonly T[], id: string, delta: number): { id: string; order: number }[] {
  const list = [...ordered]
  const i = list.findIndex((t) => t.id === id)
  if (i < 0 || !delta) return []
  const [item] = list.splice(i, 1)
  const j = delta === -Infinity ? 0 : delta === Infinity ? list.length : Math.max(0, Math.min(list.length, i + delta))
  if (j === i) return []
  list.splice(j, 0, item)
  return list.flatMap((t, k) => (t.order === k ? [] : [{ id: t.id, order: k }]))
}
