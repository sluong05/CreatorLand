import { describe, expect, it } from 'vitest'
import { createMenuRegistry } from '@renderer/ui/menuRegistry'
import { DEFAULT_SHORTCUTS, eventCombo, findConflicts, matchCommand } from '@renderer/platform/shortcuts'

describe('menu registry', () => {
  it('joins non-empty sections in order with separators, and lets features append', () => {
    const reg = createMenuRegistry<{ n: number }>()
    reg.register('b', () => [{ label: 'B' }], 20)
    reg.register('a', ({ n }) => (n > 0 ? [{ label: 'A' }] : []), 10)
    expect(reg.items({ n: 1 }).map((e) => (e === 'separator' ? '-' : e.label))).toEqual(['A', '-', 'B'])
    expect(reg.items({ n: 0 }).map((e) => (e === 'separator' ? '-' : e.label))).toEqual(['B'])
    const off = reg.register('attrs', () => [{ label: 'Copy attributes' }, { label: 'Paste attributes' }], 15)
    expect(reg.items({ n: 1 }).map((e) => (e === 'separator' ? '-' : e.label))).toEqual(['A', '-', 'Copy attributes', 'Paste attributes', '-', 'B'])
    off()
    expect(reg.sections().map((s) => s.id)).toEqual(['a', 'b'])
    // Re-registering an id replaces it.
    reg.register('b', () => [{ label: 'B2' }], 20)
    expect(reg.items({ n: 0 }).map((e) => (e === 'separator' ? '-' : e.label))).toEqual(['B2'])
  })
})

describe('timeline shortcuts', () => {
  const ev = (key: string, code: string, mods: Partial<{ shift: boolean; alt: boolean }> = {}) => ({ key, code, metaKey: false, ctrlKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt })
  it('binds Q W I O P J K L and Option+X without conflicts', () => {
    expect(findConflicts(DEFAULT_SHORTCUTS)).toEqual({})
    const m = (key: string, code: string, mods = {}) => matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev(key, code, mods), true), false)
    expect(m('q', 'KeyQ')).toBe('deleteLeft')
    expect(m('w', 'KeyW')).toBe('deleteRight')
    expect(m('i', 'KeyI')).toBe('markIn')
    expect(m('o', 'KeyO')).toBe('markOut')
    expect(m('≈', 'KeyX', { alt: true })).toBe('clearRange')
    expect(m('p', 'KeyP')).toBe('toggleMagnet')
    expect(m('`', 'Backquote')).toBe('toggleLinkage')
    expect(m('~', 'Backquote', { shift: true })).toBe('toggleLinkage')
    expect(m('j', 'KeyJ')).toBe('shuttleReverse')
    expect(m('k', 'KeyK')).toBe('shuttleStop')
    expect(m('l', 'KeyL')).toBe('shuttleForward')
    // Typing in a field never triggers them.
    expect(matchCommand(DEFAULT_SHORTCUTS, 'q', true)).toBeNull()
  })
})
