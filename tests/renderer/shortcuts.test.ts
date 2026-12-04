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

describe('customizable shortcuts', () => {
  it('records combos from key events in display form', async () => {
    const { comboFromEvent } = await import('@renderer/platform/shortcuts')
    expect(comboFromEvent(ev('k', { meta: true, shift: true }, 'KeyK'), true)).toBe('Mod+Shift+K')
    expect(comboFromEvent(ev('ArrowLeft', { shift: true }), true)).toBe('Shift+ArrowLeft')
    expect(comboFromEvent(ev(' ', {}, 'Space'), true)).toBe('Space')
    expect(comboFromEvent(ev('Shift', { shift: true }), true)).toBeNull()
    expect(comboFromEvent(ev('Escape'), true)).toBe('Escape')
  })
  it('rejects menu-reserved and already-used combos', async () => {
    const { bindingProblem } = await import('@renderer/platform/shortcuts')
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'addMarker', 'Mod+D')).toEqual({ reason: 'menu', owner: 'duplicate' })
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'addMarker', 'Space')).toEqual({ reason: 'taken', owner: 'playPause' })
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'duplicate', 'Mod+D')).toBeNull()
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'addMarker', 'Shift+M')).toBeNull()
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'addMarker', 'Mod+N')).toEqual({ reason: 'menu', owner: 'New project' })
  })
  it('sanitizes stored maps and applies changes live', async () => {
    const { sanitizeShortcuts, setShortcuts, getShortcuts, subscribeShortcuts } = await import('@renderer/platform/shortcuts')
    const m = sanitizeShortcuts({ addMarker: ['Shift+M', 3], bogus: ['X'], undo: 'nope' })
    expect(m.addMarker).toEqual(['Shift+M'])
    expect(m.undo).toEqual(DEFAULT_SHORTCUTS.undo)
    expect('bogus' in m).toBe(false)
    let seen: unknown = null
    const off = subscribeShortcuts((x) => (seen = x))
    setShortcuts(m)
    off()
    expect(seen).toBe(m)
    expect(getShortcuts()).toBe(m)
    expect(matchCommand(m, 'shift+m', false)).toBe('addMarker')
    expect(matchCommand(m, 'm', false)).toBeNull()
  })
  it('new navigation defaults map correctly', () => {
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('ArrowUp'), true), false)).toBe('prevEdit')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('ArrowRight', { shift: true }), true), false)).toBe('secondForward')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('Z', { shift: true }, 'KeyZ'), true), false)).toBe('zoomToFit')
    expect(matchCommand(DEFAULT_SHORTCUTS, eventCombo(ev('Escape'), true), true)).toBeNull()
  })
})
