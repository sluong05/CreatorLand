import { describe, expect, it } from 'vitest'
import { createEditorStore } from '@core/store/editorStore'
import { placeMediaSequence } from '@core/timeline/placement'
import { createClipForMedia } from '@core/model/factories'
import { effectiveCover, layoutCoverText, sanitizeCover, setProjectCover, wrapCoverText } from '@core/cover/cover'
import { applyMatchFirstClip, snapProjectFps } from '@core/composition/matchFirstClip'
import { effectiveSourceRange, MIN_SOURCE_RANGE, setSourceRange } from '@core/media/sourceRange'
import { ensureFolderPath, folderChains } from '@core/media/folderImport'
import { AdaptiveQuality, effectiveQuality } from '@renderer/features/preview/adaptiveQuality'
import { sortProjects } from '@renderer/features/home/homeSort'
import { DEFAULT_PREFS, sanitizePrefs } from '@renderer/features/settings/prefsModel'
import type { ProjectListing } from '@shared/ipc'
import { S, baseProject, imageMedia, videoMedia, videoTrack } from './fixtures'

describe('project cover (EX-022 / PH-021 / TL-029)', () => {
  it('clamps a frame cover into the timeline and requires a photo for image covers', () => {
    const p = baseProject()
    placeMediaSequence(p, [p.media.med_v], 0)
    const c = sanitizeCover(p, { source: 'frame', time: S(99) })
    expect(c.time).toBe(S(10) - 1)
    expect(() => sanitizeCover(p, { source: 'image', time: 0, mediaId: 'med_v' })).toThrow(/photo/)
    expect(sanitizeCover(p, { source: 'image', time: 0, mediaId: 'med_i' }).mediaId).toBe('med_i')
  })

  it('cleans cover text and drops empty text', () => {
    const p = baseProject()
    const c = sanitizeCover(p, { source: 'frame', time: 0, text: { text: 'Hi', style: 'bogus' as never, color: 'red', size: 9, y: -1, bold: true } })
    expect(c.text).toEqual({ text: 'Hi', style: 'outline', color: '#ffffff', size: 0.3, y: 0, bold: true })
    expect(sanitizeCover(p, { source: 'frame', time: 0, text: { ...c.text!, text: '   ' } }).text).toBeUndefined()
  })

  it('falls back to automatic when the cover photo is gone', () => {
    const p = baseProject()
    setProjectCover(p, { source: 'image', time: 0, mediaId: 'med_i' })
    expect(effectiveCover(p)?.mediaId).toBe('med_i')
    delete p.media.med_i
    expect(effectiveCover(p)).toBeNull()
    setProjectCover(p, null)
    expect(p.cover).toBeNull()
  })

  it('wraps and lays out text inside the canvas', () => {
    const measure = (s: string) => s.length * 10
    expect(wrapCoverText('one two three four', 75, measure)).toEqual(['one two', 'three', 'four'])
    expect(wrapCoverText('a\nb\n\n', 1000, measure)).toEqual(['a', 'b'])
    const l = layoutCoverText({ text: 'x y z', style: 'plain', color: '#ffffff', size: 0.1, y: 1, bold: true }, 100, 1000, (s, f) => s.length * f)
    expect(l.fontPx).toBe(100)
    expect(l.top + l.lines.length * l.lineHeight).toBeLessThanOrEqual(1000)
  })
})

describe('match first clip (PR-008)', () => {
  it('snaps measured frame rates', () => {
    expect(snapProjectFps(59.94006)).toBe(59.94)
    expect(snapProjectFps(29.5)).toBe(29.97)
    expect(snapProjectFps(0)).toBeNull()
  })

  it('takes size and fps from the first video in the same undo step', () => {
    const p = baseProject()
    p.media.med_tall = videoMedia('med_tall', 5, { width: 1080, height: 1920, fps: 60 })
    p.settings.matchFirstClip = 'format'
    const store = createEditorStore(p)
    const before = { w: store.getState().project.settings.width, fps: store.getState().project.settings.fps }
    store.getState().apply('Add', (d) => {
      placeMediaSequence(d, [d.media.med_tall], 0)
    })
    const s = store.getState().project.settings
    expect([s.width, s.height, s.fps]).toEqual([1080, 1920, 60])
    expect(s.matchFirstClip).toBeNull()
    store.getState().undo()
    const u = store.getState().project.settings
    expect(u.width).toBe(before.w)
    expect(u.fps).toBe(before.fps)
    expect(u.matchFirstClip).toBe('format')
  })

  it("'fps' waits for a video and ignores photos", () => {
    const p = baseProject()
    p.settings.matchFirstClip = 'fps'
    placeMediaSequence(p, [imageMedia('med_i')], 0)
    expect(applyMatchFirstClip(p)).toBe(false)
    p.media.med_v = videoMedia('med_v', 4, { fps: 25 })
    placeMediaSequence(p, [p.media.med_v], S(5))
    expect(applyMatchFirstClip(p)).toBe(true)
    expect(p.settings.fps).toBe(25)
    expect(p.settings.width).toBe(1920)
  })
})

describe('source In/Out (MI-009)', () => {
  it('limits new clips to the marked range', () => {
    const p = baseProject()
    setSourceRange(p, 'med_v', { in: S(2), out: S(5) })
    const clip = createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 } as never) as { sourceIn: number; duration: number }
    expect(clip.sourceIn).toBe(S(2))
    expect(clip.duration).toBe(S(3))
  })

  it('keeps the range valid and clears a whole-file range', () => {
    const p = baseProject()
    setSourceRange(p, 'med_v', { out: S(4) })
    setSourceRange(p, 'med_v', { in: S(6) })
    const r = p.media.med_v.sourceRange!
    expect(r.in).toBe(S(6))
    expect(r.out - r.in).toBe(MIN_SOURCE_RANGE)
    setSourceRange(p, 'med_v', { in: 0, out: S(10) })
    expect(p.media.med_v.sourceRange).toBeNull()
    expect(() => setSourceRange(p, 'med_i', { in: 0 })).toThrow()
    expect(effectiveSourceRange({ kind: 'video', duration: S(3), sourceRange: { in: S(1), out: S(9) } })).toEqual({ in: S(1), out: S(3) })
  })
})

describe('folder import (MI-003)', () => {
  it('creates nested library folders once and reuses them (case-insensitive)', () => {
    const p = baseProject()
    const a = ensureFolderPath(p, ['Shoot', 'Day 1'])
    const b = ensureFolderPath(p, ['shoot', 'Day 1'])
    expect(a).toBe(b)
    expect(Object.values(p.mediaFolders).length).toBe(2)
    expect(ensureFolderPath(p, [])).toBeNull()
    expect(folderChains([{ folders: ['A', 'B'] }, { folders: ['A'] }, { folders: [] }])).toEqual([['A'], ['A', 'B']])
  })
})

describe('adaptive preview (PF-005)', () => {
  it('steps quality down on slow frames, never above the user setting, and resets', () => {
    const q = new AdaptiveQuality({ window: 10 })
    for (let i = 0; i < 10; i++) q.frame(16, 33)
    expect(q.level).toBe(1)
    for (let i = 0; i < 10; i++) q.frame(100, 33)
    expect(q.level).toBe(0.5)
    for (let i = 0; i < 20; i++) q.frame(100, 33)
    expect(q.level).toBe(0.25)
    q.reset()
    expect(q.level).toBe(1)
    expect(effectiveQuality(0.5, true, 1)).toBe(0.5)
    expect(effectiveQuality(1, true, 0.25)).toBe(0.25)
    expect(effectiveQuality(1, false, 0.25)).toBe(1)
  })
})

describe('home sort (UI-005)', () => {
  const l = (name: string, updatedAt: string, duration: number, fileSize?: number): ProjectListing =>
    ({ path: `/p/${name}`, id: name, name, updatedAt, createdAt: updatedAt, duration, width: 1, height: 1, aspectPreset: '16:9', mediaCount: 0, clipCount: 0, fileSize }) as ProjectListing
  const list = [l('Clip 10', '2026-01-02', 5, 10), l('Clip 2', '2026-01-03', 1, 30), l('alpha', '2026-01-01', 9)]
  it('sorts by each key', () => {
    expect(sortProjects(list, 'updated').map((p) => p.name)).toEqual(['Clip 2', 'Clip 10', 'alpha'])
    expect(sortProjects(list, 'name').map((p) => p.name)).toEqual(['alpha', 'Clip 2', 'Clip 10'])
    expect(sortProjects(list, 'duration')[0].name).toBe('alpha')
    expect(sortProjects(list, 'size')[0].name).toBe('Clip 2')
  })
})

describe('new prefs (PM-009 / PR-002 / PR-008 / PR-010 / PR-011)', () => {
  it('defaults and sanitizes', () => {
    expect(sanitizePrefs({})).toEqual(DEFAULT_PREFS)
    const p = sanitizePrefs({ versionsKeep: 0, versionsIntervalMin: 999, newProjectAspect: 'auto', newProjectFps: 'match', uiScale: 3, timelineDefaultZoom: 7, timelineThumbnails: false, copyMediaOnImport: 'yes' })
    expect(p.versionsKeep).toBe(1)
    expect(p.versionsIntervalMin).toBe(120)
    expect(p.newProjectAspect).toBe('auto')
    expect(p.newProjectFps).toBe('match')
    expect(p.uiScale).toBe(1.25)
    expect(p.timelineDefaultZoom).toBe(-1)
    expect(p.timelineThumbnails).toBe(false)
    expect(p.copyMediaOnImport).toBe(false)
  })
})
