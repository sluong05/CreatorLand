/**
 * Font picker search (TX-005): filter installed families by a query and put
 * favourites and recently used fonts first. Pure so it can be unit-tested.
 */

export const MAX_RECENT_FONTS = 8

/** Case- and accent-insensitive key. */
function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/**
 * Does `font` match the query? Every word of the query must start a word of
 * the name ("hel" matches "Helvetica Neue", "neue hel" too) or appear in it.
 */
export function fontMatches(font: string, query: string): boolean {
  const q = fold(query).trim()
  if (!q) return true
  const name = fold(font)
  const words = name.split(/[\s\-_]+/)
  return q.split(/\s+/).every((part) => words.some((w) => w.startsWith(part)) || name.includes(part))
}

/** Rank: name starts with the query < a word starts with it < contained. */
function rank(font: string, query: string): number {
  const q = fold(query).trim()
  if (!q) return 0
  const name = fold(font)
  if (name.startsWith(q)) return 0
  if (name.split(/[\s\-_]+/).some((w) => w.startsWith(q))) return 1
  return 2
}

export interface FontSections {
  favorites: string[]
  recent: string[]
  all: string[]
}

/**
 * Sections for the picker. Favourites and recents only list fonts that are
 * installed (or the current font), filtered by the query too; "all" holds every
 * match, best first then alphabetical.
 */
export function fontSections(fonts: readonly string[], query: string, favorites: readonly string[], recent: readonly string[], current?: string): FontSections {
  const installed = new Set(fonts)
  if (current) installed.add(current)
  const keep = (f: string) => installed.has(f) && fontMatches(f, query)
  const favs = favorites.filter(keep)
  const favSet = new Set(favs)
  const rec = recent.filter((f) => keep(f) && !favSet.has(f)).slice(0, MAX_RECENT_FONTS)
  const all = [...installed].filter((f) => fontMatches(f, query)).sort((a, b) => rank(a, query) - rank(b, query) || a.localeCompare(b))
  return { favorites: favs, recent: rec, all }
}

/** Recent list after using `font` (most recent first, no duplicates, capped). */
export function pushRecentFont(recent: readonly string[], font: string): string[] {
  return [font, ...recent.filter((f) => f !== font)].slice(0, MAX_RECENT_FONTS)
}

/** Favourites after toggling `font`. */
export function toggleFavoriteFont(favorites: readonly string[], font: string): string[] {
  return favorites.includes(font) ? favorites.filter((f) => f !== font) : [...favorites, font].sort((a, b) => a.localeCompare(b))
}
