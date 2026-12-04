import { describe, expect, it } from 'vitest'
import { DEFAULT_SHORTCUTS, eventCombo, findConflicts, formatCombo, matchCommand, normalizeCombo } from '@renderer/platform/shortcuts'

const ev = (key: string, mods: Partial<{ meta: boolean; ctrl: boolean; shift: boolean; alt: boolean }> = {}, code = '') => ({
  key,
  code,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt
})

describe('shortcuts', () => {
  it('maps macOS key events to commands', () => {
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('z', { meta: true }, 'KeyZ'), true), false)).toBe('undo')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('Z', { meta: true, shift: true }, 'KeyZ'), true), false)).toBe('redo')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('b', { meta: true }, 'KeyB'), true), false)).toBe('split')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev(' ', {}, 'Space'), true), false)).toBe('playPause')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('Backspace'), true), false)).toBe('delete')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('ArrowLeft'), true), false)).toBe('frameBack')
  })
  it('uses Ctrl as Mod off macOS', () => {
    expect(eventCombo(ev('z', { ctrl: true }, 'KeyZ'), false)).toBe('mod+z')
    expect(eventCombo(ev('z', { meta: true }, 'KeyZ'), false)).toBe('z')
  })
  it('suppresses non-global shortcuts while editing text', () => {
    expect(matchCommand(DEFAULT_SHORTCUTS, 'space', true)).toBeNull()
    expect(matchCommand(DEFAULT_SHORTCUTS, 'backspace', true)).toBeNull()
    expect(matchCommand(DEFAULT_SHORTCUTS, 'mod+s', true)).toBe('save')
  })
  it('has no conflicting defaults and detects conflicts', () => {
    expect(findConflicts(DEFAULT_SHORTCUTS)).toEqual({})
    expect(Object.keys(findConflicts({ ...DEFAULT_SHORTCUTS, export: ['Mod+S'] }))).toEqual(['mod+s'])
    expect(normalizeCombo('Shift+Mod+Z')).toBe('mod+shift+z')
  })
  it('formats combos for display', () => {
    expect(formatCombo('Mod+Shift+Z', true)).toBe('⌘⇧Z')
    expect(formatCombo('Mod+B', false)).toBe('Ctrl+B')
  })
})
