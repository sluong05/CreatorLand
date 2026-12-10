import { describe, expect, it } from 'vitest'
import { DEFAULT_SHORTCUTS, MENU_RESERVED, eventCombo, findConflicts, matchCommand, normalizeCombo, type CommandId } from '@renderer/platform/shortcuts'
import { KEYMAP_PRESETS, matchingPreset, presetById } from '@renderer/platform/keymapPresets'

const ev = (key: string, mods: Partial<{ meta: boolean; shift: boolean; alt: boolean }> = {}, code = '') => ({
  key,
  code,
  metaKey: !!mods.meta,
  ctrlKey: false,
  shiftKey: !!mods.shift,
  altKey: !!mods.alt
})

describe('keymap presets', () => {
  it('every preset covers every command, has no conflicts and leaves menu combos with their owners', () => {
    for (const preset of KEYMAP_PRESETS) {
      expect(Object.keys(preset.map).sort()).toEqual(Object.keys(DEFAULT_SHORTCUTS).sort())
      expect(findConflicts(preset.map)).toEqual({})
      for (const [cmd, combos] of Object.entries(preset.map) as [CommandId, string[]][]) {
        for (const c of combos) {
          const owner = MENU_RESERVED[normalizeCombo(c)]
          if (owner) expect(owner).toBe(cmd)
        }
      }
      // Menu-owned defaults are never taken away.
      for (const [combo, owner] of Object.entries(MENU_RESERVED)) {
        if (owner in DEFAULT_SHORTCUTS && DEFAULT_SHORTCUTS[owner as CommandId].some((c) => normalizeCombo(c) === combo))
          expect(preset.map[owner as CommandId].map(normalizeCombo)).toContain(combo)
      }
    }
  })
  it('maps the editors’ well-known keys', () => {
    const pr = presetById('premiere')!.map
    expect(matchCommand(pr, 'c', false)).toBe('toolBlade')
    expect(matchCommand(pr, 'v', false)).toBe('toolSelect')
    expect(matchCommand(pr, 'mod+k', false)).toBe('split')
    expect(matchCommand(pr, 'mod+shift+k', false)).toBe('splitAll')
    expect(matchCommand(pr, 's', false)).toBe('toggleSnapping')
    expect(matchCommand(pr, 'shift+e', false)).toBe('toggleEnabled')
    expect(pr.split.map(normalizeCombo)).toContain('mod+b') // menu-owned key kept
    const fc = presetById('finalcut')!.map
    expect(matchCommand(fc, 'b', false)).toBe('toolBlade')
    expect(matchCommand(fc, 'a', false)).toBe('toolSelect')
    expect(matchCommand(fc, 'w', false)).toBe('insertAtPlayhead')
    expect(matchCommand(fc, 'alt+[', false)).toBe('deleteLeft')
    expect(matchCommand(fc, ',', false)).toBe('nudgeLeft')
    expect(matchCommand(fc, 'backspace', false)).toBe('rippleDelete')
    const cl = presetById('creatorland')!.map
    expect(matchCommand(cl, 'p', false)).toBe('toggleMagnet')
    expect(matchCommand(cl, 'mod+shift+b', false)).toBe('splitAll')
  })
  it('recognises which preset a map is', () => {
    expect(matchingPreset(DEFAULT_SHORTCUTS)?.id).toBe('creatorland')
    expect(matchingPreset({ ...presetById('finalcut')!.map })?.id).toBe('finalcut')
    expect(matchingPreset({ ...DEFAULT_SHORTCUTS, addMarker: ['Shift+M'] })).toBeNull()
  })
})

describe('new default keys', () => {
  it('maps tool, selection, nudge and keyframe keys', () => {
    const m = (e: ReturnType<typeof ev>) => matchCommand(DEFAULT_SHORTCUTS, eventCombo(e, true), false)
    expect(m(ev('a', {}, 'KeyA'))).toBe('toolSelect')
    expect(m(ev('b', {}, 'KeyB'))).toBe('toolBlade')
    expect(m(ev('s', {}, 'KeyS'))).toBe('toggleSkimming')
    expect(m(ev('[', {}, 'BracketLeft'))).toBe('selectLeft')
    expect(m(ev(']', {}, 'BracketRight'))).toBe('selectRight')
    expect(m(ev('B', { meta: true, shift: true }, 'KeyB'))).toBe('splitAll')
    expect(m(ev('ArrowLeft', { alt: true }))).toBe('nudgeLeft')
    expect(m(ev('ArrowRight', { alt: true, shift: true }))).toBe('nudgeRightMore')
    expect(m(ev('g', { meta: true }, 'KeyG'))).toBe('group')
    expect(m(ev('G', { meta: true, shift: true }, 'KeyG'))).toBe('ungroup')
    expect(m(ev('v', {}, 'KeyV'))).toBe('toggleEnabled')
    // macOS ⌥ turns these into other characters; the physical key still matches.
    expect(m(ev('˚', { alt: true }, 'KeyK'))).toBe('toggleKeyframe')
    expect(m(ev('“', { alt: true }, 'BracketLeft'))).toBe('prevKeyframe')
    expect(m(ev('‘', { alt: true }, 'BracketRight'))).toBe('nextKeyframe')
    expect(m(ev('ƒ', { meta: true, alt: true }, 'KeyF'))).toBe('fullscreenPreview')
    // Freeze frame keeps ⌘⇧F (app menu).
    expect(m(ev('F', { meta: true, shift: true }, 'KeyF'))).toBe('freezeFrame')
    // Shift+` (~) still reaches linkage (no ⌥, so no physical-key mapping).
    expect(m(ev('~', { shift: true }, 'Backquote'))).toBe('toggleLinkage')
  })
})
