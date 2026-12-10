import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ Menu: { buildFromTemplate: vi.fn() } }))
const { spellMenuTemplate } = await import('../../src/main/spellcheck')

describe('spell check context menu (TX-056)', () => {
  it('offers suggestions, learn spelling and edit commands for a misspelt word', () => {
    const replace = vi.fn()
    const learn = vi.fn()
    const t = spellMenuTemplate({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'tea'], editFlags: { canCut: true, canCopy: true, canPaste: true } as never, selectionText: 'teh' }, { replace, learn })!
    expect(t[0].label).toBe('the')
    t[0].click!({} as never, undefined, {} as never)
    expect(replace).toHaveBeenCalledWith('the')
    const learnItem = t.find((i) => String(i.label).startsWith('Learn spelling'))!
    learnItem.click!({} as never, undefined, {} as never)
    expect(learn).toHaveBeenCalledWith('teh')
    expect(t.some((i) => i.role === 'paste')).toBe(true)
  })

  it('no guesses, a correct word, and non-editable targets', () => {
    const a = { replace: vi.fn(), learn: vi.fn() }
    expect(spellMenuTemplate({ isEditable: true, misspelledWord: 'qzxv', dictionarySuggestions: [], editFlags: {} as never, selectionText: '' }, a)![0]).toEqual({ label: 'No guesses found', enabled: false })
    expect(spellMenuTemplate({ isEditable: true, misspelledWord: '', dictionarySuggestions: [], editFlags: {} as never, selectionText: '' }, a)![0].role).toBe('cut')
    expect(spellMenuTemplate({ isEditable: false, misspelledWord: '', dictionarySuggestions: [], editFlags: {} as never, selectionText: '' }, a)).toBeNull()
  })
})
