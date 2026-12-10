import { describe, expect, it } from 'vitest'
import { DEFAULT_PREFS, sanitizePrefs } from '@renderer/features/settings/prefsModel'
import { addClip, createClipForMedia, createTextClip, validateProject, type AudioClip, type Project, type VideoClip } from '@core/index'
import { addEffect } from '@core/effects/operations'
import { addTrack } from '@core/timeline/operations'
import {
  MAX_RECENTS,
  addBrandColor,
  addBrandFont,
  addBrandLogo,
  addPreset,
  applyPreset,
  capturePreset,
  emptyUserLibrary,
  filterByChip,
  fontsWithBrandFirst,
  isFavorite,
  normalizeHex,
  parseUserPreset,
  presetKindsFor,
  pushRecent,
  pushRecentColor,
  removeBrandColor,
  removePreset,
  renamePreset,
  sanitizeUserLibrary,
  setDefaultTextStyle,
  textStyleOf,
  toggleFavorite
} from '@core/library/userLibrary'
import { defaultGroupData, groupIsDefault, resetGroup } from '@core/timeline/groupDefaults'
import { parseTimecode } from '@core/model/time'
import { SAFE_ZONES, contentSafeRect, safeZone } from '@core/composition/safeZones'
import { queryMedia, usedMediaIds } from '@core/media/library'
import { KIND_TABS, SECTION_TAB, sectionTab, sectionVisible, type PropKind, type SectionId } from '@renderer/features/properties/propTabModel'
import { sanitizeLayout, DEFAULT_LAYOUT } from '@renderer/state/ui'
import { S, audioTrack, baseProject, videoTrack } from './fixtures'

const vid = (p: Project, start: number) => addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start })) as VideoClip
const aud = (p: Project, start: number) => addClip(p, createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start })) as AudioClip

describe('favourites and recents (TP-010, TP-011)', () => {
  it('toggles stars per library kind and survives sanitize (a reload)', () => {
    let lib = emptyUserLibrary()
    lib = toggleFavorite(lib, 'filter', 'mono')
    lib = toggleFavorite(lib, 'effect', 'glitch')
    expect(isFavorite(lib, 'filter', 'mono')).toBe(true)
    expect(isFavorite(lib, 'effect', 'mono')).toBe(false)
    const reloaded = sanitizeUserLibrary(JSON.parse(JSON.stringify(lib)))
    expect(reloaded.favorites).toEqual({ filter: ['mono'], effect: ['glitch'] })
    lib = toggleFavorite(reloaded, 'filter', 'mono')
    expect(isFavorite(lib, 'filter', 'mono')).toBe(false)
  })

  it('keeps recents most recent first, without duplicates, capped at 12', () => {
    let lib = emptyUserLibrary()
    for (let i = 0; i < 20; i++) lib = pushRecent(lib, 'effect', `fx${i}`)
    lib = pushRecent(lib, 'effect', 'fx5')
    const r = lib.recents.effect!
    expect(r.length).toBe(MAX_RECENTS)
    expect(r[0]).toBe('fx5')
    expect(r[1]).toBe('fx19')
    expect(new Set(r).size).toBe(r.length)
  })

  it('filters a library list by the Favourites and Recent chips', () => {
    const items = [{ id: 'blur' }, { id: 'glow' }, { id: 'shake' }]
    let lib = toggleFavorite(emptyUserLibrary(), 'effect', 'shake')
    lib = toggleFavorite(lib, 'effect', 'blur')
    lib = pushRecent(lib, 'effect', 'glow')
    lib = pushRecent(lib, 'effect', 'blur')
    lib = pushRecent(lib, 'effect', 'gone') // removed from the catalog: skipped
    expect(filterByChip(items, (i) => i.id, 'favorites', lib, 'effect').map((i) => i.id)).toEqual(['blur', 'shake'])
    expect(filterByChip(items, (i) => i.id, 'recent', lib, 'effect').map((i) => i.id)).toEqual(['blur', 'glow'])
  })

  it('drops malformed data when loading', () => {
    const lib = sanitizeUserLibrary({ favorites: { filter: ['a', 7, 'a', ''], bogus: ['x'] }, recents: 'x', presets: [{ id: 'p' }], brand: { colors: ['#FFCC00', 'nope', '#fc0'], fonts: [' Inter ', 3], logos: [{ id: 'l', path: '/x.png' }, { id: 'l2' }] }, recentColors: ['#000'], defaultTextStyle: { fontSize: -1, color: '#ABCDEF', align: 'middle' } })
    expect(lib.favorites).toEqual({ filter: ['a'] })
    expect(lib.recents).toEqual({})
    expect(lib.presets).toEqual([])
    expect(lib.brand.colors).toEqual(['#ffcc00'])
    expect(lib.brand.fonts).toEqual(['Inter'])
    expect(lib.brand.logos.map((l) => l.id)).toEqual(['l'])
    expect(lib.recentColors).toEqual(['#000000'])
    expect(lib.defaultTextStyle).toEqual({ color: '#abcdef' })
    expect(sanitizeUserLibrary(null)).toEqual(emptyUserLibrary())
  })
})

describe('brand kit (TP-015)', () => {
  it('adds and removes colours, fonts and logos with validation', () => {
    let lib = addBrandColor(emptyUserLibrary(), '#FFCC00')
    lib = addBrandColor(lib, 'ffcc00') // same colour
    expect(lib.brand.colors).toEqual(['#ffcc00'])
    expect(() => addBrandColor(lib, 'yellow')).toThrow(/colour/)
    lib = removeBrandColor(lib, '#FFCC00')
    expect(lib.brand.colors).toEqual([])
    lib = addBrandFont(lib, 'Inter')
    expect(fontsWithBrandFirst(['Arial', 'Inter', 'Zed'], lib.brand.fonts)).toEqual({ brand: ['Inter'], rest: ['Arial', 'Zed'] })
    lib = addBrandLogo(lib, { id: 'logo1', name: 'Logo', path: '/a/logo.png' })
    lib = addBrandLogo(lib, { id: 'logo2', name: 'Again', path: '/a/logo.png' })
    expect(lib.brand.logos.length).toBe(1)
    expect(normalizeHex('#AbC')).toBe('#aabbcc')
    let r = emptyUserLibrary()
    for (const c of ['#111111', '#222222', '#111111']) r = pushRecentColor(r, c)
    expect(r.recentColors).toEqual(['#111111', '#222222'])
  })
})

describe('saved presets (TP-014)', () => {
  it('an effects preset applied to another clip gives identical values, in one edit', () => {
    const p = baseProject()
    const a = vid(p, 0)
    const b = vid(p, S(10))
    addEffect(p, a.id, 'sepia')
    a.visual.effects[0].params.amount = 0.42
    a.visual.filter = { presetId: 'mono', intensity: 0.7 }
    const preset = capturePreset(a, 'effects', 'Soft mono', 'upr_1')
    const lib = addPreset(emptyUserLibrary(), JSON.parse(JSON.stringify(preset)))
    const stored = sanitizeUserLibrary(JSON.parse(JSON.stringify(lib))).presets[0]
    expect(stored.name).toBe('Soft mono')
    expect(applyPreset(p, [b.id], stored)).toEqual([b.id])
    const nb = p.clips[b.id] as VideoClip
    expect(nb.visual.filter).toEqual({ presetId: 'mono', intensity: 0.7 })
    expect(nb.visual.effects.map((e) => [e.type, e.params.amount])).toEqual([['sepia', 0.42]])
    expect(nb.visual.effects[0].id).not.toBe(a.visual.effects[0].id)
    expect(validateProject(p)).toEqual([])
  })

  it('captures and applies animation and audio presets; kinds follow the clip type', () => {
    const p = baseProject()
    const a = vid(p, 0)
    const au = aud(p, 0)
    a.visual.animationIn = { preset: 'pop', duration: S(0.5) }
    a.audio.volume = 0.5
    a.audio.fadeIn = S(1)
    const anim = capturePreset(a, 'animation', '', 'upr_a')
    expect(anim.name).toBe('Animation')
    const audio = capturePreset(a, 'audio', 'Quiet', 'upr_b')
    applyPreset(p, [au.id], audio)
    expect((p.clips[au.id] as AudioClip).audio.volume).toBe(0.5)
    expect((p.clips[au.id] as AudioClip).audio.fadeIn).toBe(S(1))
    expect(presetKindsFor(au)).toEqual(['audio'])
    expect(() => capturePreset(au, 'animation', 'x', 'y')).toThrow()
    const t = createTextClip({ trackId: '', start: 0 }, { content: 'Hi' })
    expect(presetKindsFor(t)).toEqual(['effects', 'animation'])
  })

  it('rejects presets with unknown effects or bad shapes; rename and delete', () => {
    expect(parseUserPreset({ id: 'x', name: 'Bad', kind: 'effects', groups: { effects: { values: { 'visual.effects': [{ id: 'e', type: 'not-an-effect', params: {} }] }, absent: [], keyframes: {} } } })).toBeNull()
    expect(parseUserPreset({ id: 'x', name: 'Bad', kind: 'audio', groups: { audio: { values: { audio: { volume: 'loud' } } } } })).toBeNull()
    expect(parseUserPreset({ id: 'x', name: '', kind: 'audio', groups: {} })).toBeNull()
    const p = baseProject()
    const a = vid(p, 0)
    let lib = addPreset(emptyUserLibrary(), capturePreset(a, 'audio', 'One', 'upr_1'))
    lib = renamePreset(lib, 'upr_1', 'Two')
    expect(lib.presets[0].name).toBe('Two')
    expect(() => renamePreset(lib, 'upr_1', '  ')).toThrow()
    expect(removePreset(lib, 'upr_1').presets).toEqual([])
  })
})

describe('group reset (UI-013)', () => {
  it('Reset on Adjust sets every slider back to 0 and drops its keyframes', () => {
    const p = baseProject()
    const a = vid(p, 0)
    a.visual.adjustments.brightness = 0.3
    a.visual.adjustments.contrast = -0.2
    a.keyframes['visual.adjustments.exposure'] = [{ id: 'k1', time: 0, value: 0.5, easing: 'linear' } as never]
    a.visual.opacity = 0.5
    expect(groupIsDefault(a, 'adjust')).toBe(false)
    resetGroup(p, [a.id], 'adjust')
    const c = p.clips[a.id] as VideoClip
    expect(Object.values(c.visual.adjustments).every((v) => v === 0)).toBe(true)
    expect(c.keyframes['visual.adjustments.exposure']).toBeUndefined()
    expect(c.visual.opacity).toBe(0.5) // other groups untouched
    expect(groupIsDefault(c, 'adjust')).toBe(true)
  })

  it('resets text style but keeps the words, speed to 1x, audio to defaults; refuses missing groups', () => {
    const p = baseProject()
    const tt = addTrack(p, 'text')
    const t = addClip(p, { ...createTextClip({ trackId: tt.id, start: 0 }, { content: 'Hello', color: '#ff0000', fontSize: 0.2 }) })
    resetGroup(p, [t.id], 'textStyle')
    const tc = p.clips[t.id]
    expect(tc.type === 'text' && [tc.text.content, tc.text.color, tc.text.fontSize]).toEqual(['Hello', '#ffffff', 0.07])
    const a = vid(p, 0)
    a.speed = 2
    a.duration = S(5)
    resetGroup(p, [a.id], 'speed')
    expect((p.clips[a.id] as VideoClip).speed).toBe(1)
    expect((p.clips[a.id] as VideoClip).duration).toBe(S(10))
    const au = aud(p, 0)
    au.audio.volume = 0.2
    resetGroup(p, [au.id], 'audio')
    expect((p.clips[au.id] as AudioClip).audio.volume).toBe(1)
    expect(() => resetGroup(p, [au.id], 'mask')).toThrow(/Nothing to reset/)
    expect(defaultGroupData(au, 'adjust')).toBeNull()
    expect(validateProject(p)).toEqual([])
  })
})

describe('default text style (TP-025)', () => {
  it('stores the style without the words', () => {
    const t = createTextClip({ trackId: '', start: 0 }, { content: 'Secret words', fontFamily: 'Inter', color: '#FFCC00', fontSize: 0.1 })
    const style = textStyleOf(t.text)
    expect(style).not.toHaveProperty('content')
    expect(style.fontFamily).toBe('Inter')
    expect(style.color).toBe('#ffcc00')
    const lib = setDefaultTextStyle(emptyUserLibrary(), style)
    expect(sanitizeUserLibrary(JSON.parse(JSON.stringify(lib))).defaultTextStyle).toEqual(lib.defaultTextStyle)
  })
})

describe('typed timecodes (UI-018)', () => {
  it('parses HH:MM:SS:FF, MM:SS:FF, MM:SS and seconds, snapped to frames', () => {
    expect(parseTimecode('00:00:05:12', 30)).toBe(5_400_000)
    expect(parseTimecode('0:05:12', 30)).toBe(5_400_000)
    expect(parseTimecode('1:30', 30)).toBe(90_000_000)
    expect(parseTimecode('5.5', 30)).toBe(5_500_000)
    expect(parseTimecode('2s', 25)).toBe(2_000_000)
    expect(parseTimecode('01:00:00:00', 24)).toBe(3_600_000_000)
    expect(parseTimecode('00;00;01;00', 30)).toBe(1_000_000)
  })
  it('rejects junk and out-of-range frames', () => {
    for (const bad of ['', 'abc', '00:00:01:30', '1::2', '1:2:3:4:5', '-3', '00:61'] as const) expect(parseTimecode(bad, 30)).toBeNull()
  })
})

describe('safe zones (UI-020)', () => {
  it('vertical layouts cover a right-side button column and a bottom caption zone', () => {
    for (const z of SAFE_ZONES.filter((z) => z.id !== 'standard')) {
      const right = z.covered.find((r) => r.x > 0.8 && r.y > 0.3 && r.y + r.h < 0.95)
      const bottom = z.covered.find((r) => r.y > 0.7 && r.x === 0 && r.w < 1)
      expect(right, z.id).toBeTruthy()
      expect(bottom, z.id).toBeTruthy()
      for (const r of z.covered) expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= 1.0001 && r.y + r.h <= 1.0001).toBe(true)
      const c = contentSafeRect(z)
      expect(c.w).toBeGreaterThan(0.5)
      expect(c.h).toBeGreaterThan(0.5)
    }
    expect(safeZone('nope').id).toBe('standard')
  })
})

describe('used media (MI-012)', () => {
  it('lists used / unused media and updates when clips change', () => {
    const p = baseProject()
    const a = vid(p, 0)
    expect([...usedMediaIds(p)]).toEqual(['med_v'])
    expect(queryMedia(p, { filter: 'used' }).map((m) => m.id)).toEqual(['med_v'])
    expect(queryMedia(p, { filter: 'unused' }).map((m) => m.id).sort()).toEqual(['med_a', 'med_i'])
    delete p.clips[a.id]
    expect(queryMedia(p, { filter: 'used' })).toEqual([])
  })
})

describe('properties tabs (UI-012)', () => {
  const ALL_SECTIONS: SectionId[] = ['transform', 'layer', 'crop', 'style', 'canvasBg', 'mask', 'chroma', 'adjust', 'color', 'animation', 'keyframes', 'multicam', 'speed', 'smooth', 'stabilize', 'followcam', 'tracking', 'follow', 'beat', 'effects', 'audio', 'audioVoice', 'textStyle', 'shape', 'textAnim', 'captions', 'adjLayer', 'blurRegion']
  it('puts every section in one of the clip type tabs, and All shows everything', () => {
    for (const kind of Object.keys(KIND_TABS) as PropKind[]) {
      for (const s of ALL_SECTIONS) {
        expect(KIND_TABS[kind]).toContain(sectionTab(kind, s))
        expect(sectionVisible(kind, 'all', s)).toBe(true)
      }
      for (const t of Object.values(SECTION_TAB[kind])) expect(kind === 'image' || KIND_TABS[kind].includes(t!)).toBe(true)
    }
    expect(sectionVisible('video', 'audio', 'audio')).toBe(true)
    expect(sectionVisible('video', 'audio', 'adjust')).toBe(false)
    expect(sectionTab('audio', 'audioVoice')).toBe('voice')
    expect(sectionTab('text', 'captions')).toBe('captions')
    expect(sectionTab('video', 'chroma')).toBe('cutout')
  })
})

describe('layout (UI-003)', () => {
  it('sanitizes stored layouts and keeps hidden flags', () => {
    expect(sanitizeLayout({ leftWidth: 'x', rightWidth: 9999999, timelineHeight: 400, hideProperties: true, hideLibrary: 'yes' })).toEqual({ ...DEFAULT_LAYOUT, timelineHeight: 400, hideProperties: true })
    expect(sanitizeLayout(null)).toEqual(DEFAULT_LAYOUT)
  })
})

describe('default text length (TP-025)', () => {
  it('defaults to 5 s and clamps stored values to 0.1–600 s', () => {
    expect(DEFAULT_PREFS.textDurationUs).toBe(5_000_000)
    expect(sanitizePrefs({ textDurationUs: 2_500_000 }).textDurationUs).toBe(2_500_000)
    expect(sanitizePrefs({ textDurationUs: 10 }).textDurationUs).toBe(100_000)
    expect(sanitizePrefs({ textDurationUs: 1e12 }).textDurationUs).toBe(600_000_000)
    expect(sanitizePrefs({ textDurationUs: 'x' }).textDurationUs).toBe(5_000_000)
  })
})
