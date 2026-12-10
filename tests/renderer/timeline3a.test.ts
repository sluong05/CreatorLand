import { describe, expect, it } from 'vitest'
import { DEFAULT_SHORTCUTS, bindingProblem, eventCombo, findConflicts, matchCommand } from '@renderer/platform/shortcuts'
import { assignCombo, removeCombo } from '@renderer/platform/shortcutAssign'
import { clipBadges } from '@renderer/features/timeline/clipBadges'
import { FrameStats } from '@renderer/features/preview/frameStats'
import { createClipForMedia, createProject, createTextClip } from '@core/index'
import { videoMedia } from '../core/fixtures'

const ev = (key: string, code: string, mods: Partial<{ meta: boolean; shift: boolean; alt: boolean }> = {}) => ({ key, code, metaKey: !!mods.meta, ctrlKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt })

describe('3A shortcuts', () => {
  it('new defaults have no conflicts and match their key events', () => {
    expect(findConflicts(DEFAULT_SHORTCUTS)).toEqual({})
    const m = (e: ReturnType<typeof ev>) => matchCommand(DEFAULT_SHORTCUTS, eventCombo(e, true), false)
    expect(m(ev('m', 'KeyM', { shift: true }))).toBe('nextMarker')
    expect(m(ev('µ', 'KeyM', { alt: true }))).toBe('addMarkerNextColor')
    expect(m(ev('M', 'KeyM', { alt: true, shift: true }))).toBe('prevMarker')
    expect(m(ev('≥', 'Period', { meta: true, alt: true }))).toBe('volumeUp')
    expect(m(ev('˘', 'Period', { meta: true, alt: true, shift: true }))).toBe('volumeUpMore')
    expect(m(ev(']', 'BracketRight', { meta: true }))).toBe('bringForward')
    expect(m(ev('‘', 'BracketRight', { meta: true, alt: true }))).toBe('bringToFront')
    expect(m(ev('r', 'KeyR', { meta: true }))).toBe('showSpeed')
    expect(m(ev('±', 'Equal', { alt: true, shift: true }))).toBe('previewZoomIn')
    expect(m(ev('F6', 'F6'))).toBe('focusNextPanel')
    expect(m(ev('a', 'KeyA', { meta: true, shift: true }))).toBe('deselect')
  })
  it('KB-002: add an alternate binding, and reassign a taken combo', () => {
    const withAlt = assignCombo(DEFAULT_SHORTCUTS, 'addMarker', 'Shift+K', 'add')
    expect(withAlt.addMarker).toEqual(['M', 'Shift+K'])
    expect(assignCombo(withAlt, 'addMarker', 'Shift+K', 'add').addMarker).toEqual(['M', 'Shift+K'])
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'addMarker', 'N')).toEqual({ reason: 'taken', owner: 'toggleSnapping' })
    const moved = assignCombo(DEFAULT_SHORTCUTS, 'addMarker', 'N', 'replace', 'toggleSnapping')
    expect(moved.toggleSnapping).toEqual([])
    expect(moved.addMarker).toEqual(['N'])
    expect(findConflicts(moved)).toEqual({})
    expect(removeCombo(DEFAULT_SHORTCUTS, 'redo', 'Mod+Y').redo).toEqual(['Mod+Shift+Z'])
  })
})

describe('TL-043 clip badges', () => {
  it('derives icons from the clip and drops them when the setting goes', () => {
    const p = createProject()
    const v = createClipForMedia(videoMedia(), { trackId: p.tracks[0].id, start: 0 })
    if (v.type !== 'video') throw new Error()
    expect(clipBadges(v)).toEqual([])
    v.visual.filter = { presetId: 'warm', intensity: 1 }
    v.visual.effects.push({ id: 'e', type: 'blur' as never, enabled: true, params: {} })
    v.visual.mask.shape = 'ellipse'
    v.visual.animationIn = { preset: 'fade-in' as never, duration: 500_000 }
    v.audio.muted = true
    v.keyframes['visual.opacity'] = [{ id: 'k', time: 0, value: 1, easing: 'linear' }]
    expect(clipBadges(v).map((b) => b.id)).toEqual(['filter', 'effects', 'mask', 'animation', 'keyframes', 'muted'])
    v.visual.filter = null
    expect(clipBadges(v).map((b) => b.id)).not.toContain('filter')
    const t = createTextClip({ trackId: p.tracks[0].id, start: 0 })
    expect(clipBadges(t)).toEqual([])
  })
})

describe('PF-016 frame stats', () => {
  it('counts drawn and skipped frames, ignores seeks', () => {
    const f = new FrameStats()
    const us = (i: number) => Math.round((i * 1e6) / 30)
    for (let i = 0; i < 30; i++) f.frame(us(i), 30, i * 33.3)
    expect(f.drawn).toBe(30)
    expect(f.dropped).toBe(0)
    expect(f.fps(29 * 33.3)).toBeGreaterThan(29)
    f.frame(us(33), 30, 1000)
    expect(f.dropped).toBe(3)
    f.frame(us(300), 30, 1033)
    expect(f.dropped).toBe(3)
    f.reset()
    expect(f.fps(2000)).toBe(0)
  })
})
