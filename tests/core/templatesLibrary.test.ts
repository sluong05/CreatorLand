import { describe, expect, it } from 'vitest'
import { BUILT_IN_TEMPLATES, createProject, insertTemplate, templateDuration, validateProject } from '@core/index'
import { TEMPLATE_CATEGORIES, filterTemplates } from '@core/text/templateSearch'
import { sanitizeRuns } from '@core/text/runs'
import { EXTRA_TEMPLATES } from '@core/text/templatesExtra'

describe('built-in templates (TP-001)', () => {
  it('has at least 30 templates across at least 5 categories, with unique ids', () => {
    expect(BUILT_IN_TEMPLATES.length).toBeGreaterThanOrEqual(30)
    expect(EXTRA_TEMPLATES.length).toBeGreaterThanOrEqual(20)
    const cats = new Set(BUILT_IN_TEMPLATES.map((t) => t.category))
    expect(cats.size).toBeGreaterThanOrEqual(5)
    for (const c of cats) expect(TEMPLATE_CATEGORIES.some((x) => x.id === c)).toBe(true)
    expect(new Set(BUILT_IN_TEMPLATES.map((t) => t.id)).size).toBe(BUILT_IN_TEMPLATES.length)
    expect(filterTemplates(BUILT_IN_TEMPLATES, '', 'end-card').length).toBeGreaterThanOrEqual(3)
    expect(filterTemplates(BUILT_IN_TEMPLATES, 'subscribe').length).toBeGreaterThanOrEqual(1)
  })

  it('every template inserts valid, grouped clips into a project', () => {
    for (const t of BUILT_IN_TEMPLATES) {
      const p = createProject(t.name)
      const ids = insertTemplate(p, t, 1_000_000)
      expect(ids.length).toBe(t.items.length)
      const clips = ids.map((id) => p.clips[id])
      if (ids.length > 1) {
        const g = clips[0].groupId
        expect(g).toBeTruthy()
        expect(clips.every((c) => c.groupId === g)).toBe(true)
      }
      const end = Math.max(...clips.map((c) => c.start + c.duration))
      expect(end - 1_000_000).toBe(templateDuration(t))
      for (const c of clips) {
        if (c.type !== 'text') continue
        expect(c.text.content.length).toBeGreaterThan(0)
        // Style runs line up with the content.
        if (c.text.runs) expect(sanitizeRuns(c.text.runs, c.text.content.length)).toEqual(c.text.runs)
      }
      const problems = validateProject(p)
      expect(problems, `${t.name}: ${JSON.stringify(problems)}`).toEqual([])
    }
  })
})
