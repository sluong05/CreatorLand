/**
 * Text template browser (TP-003): categories and search over built-in and
 * saved templates. Search looks at the name, the category and the words the
 * template's text layers say.
 */
import type { GraphicTemplate, TemplateCategory } from './templates'

export const TEMPLATE_CATEGORIES: { id: TemplateCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'title', label: 'Titles' },
  { id: 'lower-third', label: 'Lower thirds' },
  { id: 'scoreboard', label: 'Scoreboards' },
  { id: 'subtitle', label: 'Subtitles' },
  { id: 'callout', label: 'Call-outs' },
  { id: 'end-card', label: 'End cards' },
  { id: 'custom', label: 'Mine' }
]

function categoryLabel(c: TemplateCategory): string {
  return TEMPLATE_CATEGORIES.find((x) => x.id === c)?.label ?? c
}

function haystack(t: GraphicTemplate): string {
  const texts = t.items.map((i) => (i.clip.type === 'text' ? i.clip.text.content : '')).join(' ')
  return `${t.name} ${categoryLabel(t.category)} ${t.category} ${texts}`.toLowerCase()
}

/** Templates in `category` ('all' = any) matching every word of `query`, in their original order. */
export function filterTemplates(list: readonly GraphicTemplate[], query: string, category: TemplateCategory | 'all' = 'all'): GraphicTemplate[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return list.filter((t) => {
    if (category !== 'all' && t.category !== category && !(category === 'custom' && !t.builtIn)) return false
    if (!words.length) return true
    const h = haystack(t)
    return words.every((w) => h.includes(w))
  })
}

/** Categories that have at least one template (plus 'all'), for the chip row. */
export function usedCategories(list: readonly GraphicTemplate[]): typeof TEMPLATE_CATEGORIES {
  return TEMPLATE_CATEGORIES.filter((c) => c.id === 'all' || list.some((t) => t.category === c.id || (c.id === 'custom' && !t.builtIn)))
}
