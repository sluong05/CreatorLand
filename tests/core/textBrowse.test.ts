import { describe, expect, it } from 'vitest'
import { fontMatches, fontSections, pushRecentFont, toggleFavoriteFont, MAX_RECENT_FONTS } from '@core/text/fontSearch'
import { filterTemplates, usedCategories } from '@core/text/templateSearch'
import { BUILT_IN_TEMPLATES, type GraphicTemplate } from '@core/text/templates'

const FONTS = ['Arial', 'Helvetica', 'Helvetica Neue', 'Georgia', 'Gill Sans', 'Times New Roman', 'Avenir Next']

describe('font search, favourites and recents (TX-005)', () => {
  it('"hel" narrows to Helvetica families', () => {
    expect(fontSections(FONTS, 'hel', [], []).all).toEqual(['Helvetica', 'Helvetica Neue'])
    expect(fontMatches('Times New Roman', 'new rom')).toBe(true)
    expect(fontMatches('Times New Roman', 'xyz')).toBe(false)
  })

  it('puts favourites and recents first, filtered and de-duplicated', () => {
    const s = fontSections(FONTS, '', ['Georgia', 'Not Installed'], ['Georgia', 'Arial'], 'Custom Current')
    expect(s.favorites).toEqual(['Georgia'])
    expect(s.recent).toEqual(['Arial'])
    expect(s.all).toContain('Custom Current')
  })

  it('keeps a capped, most-recent-first list and toggles favourites', () => {
    let r: string[] = []
    for (const f of [...FONTS, 'Arial']) r = pushRecentFont(r, f)
    expect(r[0]).toBe('Arial')
    expect(r.length).toBeLessThanOrEqual(MAX_RECENT_FONTS)
    expect(new Set(r).size).toBe(r.length)
    expect(toggleFavoriteFont(['B'], 'A')).toEqual(['A', 'B'])
    expect(toggleFavoriteFont(['A', 'B'], 'A')).toEqual(['B'])
  })
})

describe('template search and categories (TP-003)', () => {
  const mine: GraphicTemplate = { ...BUILT_IN_TEMPLATES[0], id: 'u1', name: 'Club intro', category: 'custom', builtIn: false }
  const all = [...BUILT_IN_TEMPLATES, mine]

  it('filters by category', () => {
    const lower = filterTemplates(all, '', 'lower-third')
    expect(lower.length).toBeGreaterThan(0)
    expect(lower.every((t) => t.category === 'lower-third')).toBe(true)
    expect(filterTemplates(all, '', 'custom')).toEqual([mine])
    expect(filterTemplates(all, '', 'all')).toHaveLength(all.length)
  })

  it('searches names, categories and the words in the template', () => {
    expect(filterTemplates(all, 'club').map((t) => t.id)).toEqual(['u1'])
    expect(filterTemplates(all, 'lower thirds').length).toBe(filterTemplates(all, '', 'lower-third').length)
    expect(filterTemplates(all, 'zzzz')).toEqual([])
  })

  it('lists only categories that have templates', () => {
    const cats = usedCategories(BUILT_IN_TEMPLATES).map((c) => c.id)
    expect(cats).toContain('all')
    expect(cats).not.toContain('custom')
    expect(usedCategories(all).map((c) => c.id)).toContain('custom')
  })
})
