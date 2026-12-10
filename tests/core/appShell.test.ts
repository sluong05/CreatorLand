/**
 * Stream 1H (app shell): library multi-select helpers, removing media in use,
 * media needed by an export range, animated image timing, photo length
 * default, export presets, import formats and preference validation.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { createClipForMedia, createImageClip, DEFAULT_IMAGE_DURATION, defaultImageDuration, setDefaultImageDuration } from '@core/model/factories'
import { addClip } from '@core/timeline/operations'
import { mediaInUse, mediaUsedInRange, rangeSelection, removeMediaAssets } from '@core/media/library'
import { animatedImageTime, resolveFrame } from '@core/composition/resolve'
import { planDirect } from '@core/export/directPlan'
import { validateProject } from '@core/model/validate'
import { defaultExportSettings, normalizeSettings, validateExportSettings } from '@shared/export'
import { applyExportPreset, BUILT_IN_EXPORT_PRESETS, presetFromSettings, resolutionChoiceFor, sanitizeUserPresets } from '@shared/exportPresets'
import { conversionReason } from '@shared/mediaSupport'
import { ALL_MEDIA_EXTENSIONS, mediaKindForPath } from '@shared/mediaFormats'
import { autoProxyReason, DEFAULT_PREFS, sanitizePrefs } from '@renderer/features/settings/prefsModel'
import { frameDelayUs, frameIndexAt } from '@renderer/features/preview/render/animatedImage'
import { S, baseProject, imageMedia, videoMedia, videoTrack } from './fixtures'

describe('library multi-select', () => {
  const order = ['a', 'b', 'c', 'd', 'e']
  it('selects a shift-click range in display order, either direction', () => {
    expect(rangeSelection(order, 'b', 'd')).toEqual(['b', 'c', 'd'])
    expect(rangeSelection(order, 'd', 'b')).toEqual(['d', 'c', 'b'])
    expect(rangeSelection(order, null, 'c')).toEqual(['c'])
    expect(rangeSelection(order, 'gone', 'c')).toEqual(['c'])
    expect(rangeSelection(order, 'a', 'zzz')).toEqual([])
  })

  it('finds media in use and refuses to remove it unless clips go too', () => {
    const p = baseProject()
    const v = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    expect(mediaInUse(p, ['med_v', 'med_a', 'med_i'])).toEqual(['med_v'])
    expect(() => removeMediaAssets(p, ['med_v', 'med_i'])).toThrow(/used on the timeline/)
    expect(p.media.med_i).toBeDefined()
    expect(removeMediaAssets(p, ['med_i', 'med_a'])).toBe(2)
    expect(Object.keys(p.media)).toEqual(['med_v'])
    expect(removeMediaAssets(p, ['med_v'], { withClips: true })).toBe(1)
    expect(p.clips[v.id]).toBeUndefined()
    expect(validateProject(p)).toEqual([])
  })
})

describe('media needed by an export range (EX-024)', () => {
  it('lists media of enabled clips overlapping the range, first use first', () => {
    const p = baseProject()
    const vt = videoTrack(p)
    addClip(p, { ...createClipForMedia(p.media.med_i, { trackId: vt, start: S(20) }), duration: S(2) })
    addClip(p, createClipForMedia(p.media.med_v, { trackId: vt, start: 0 }))
    expect(mediaUsedInRange(p, { start: 0, end: S(30) }).map((m) => m.id)).toEqual(['med_v', 'med_i'])
    expect(mediaUsedInRange(p, { start: S(15), end: S(30) }).map((m) => m.id)).toEqual(['med_i'])
    expect(mediaUsedInRange(p, { start: S(10), end: S(20) }).map((m) => m.id)).toEqual([])
    // Hidden track: a silent picture isn't needed.
    p.tracks.find((t) => t.id === vt)!.hidden = true
    expect(mediaUsedInRange(p, { start: 0, end: S(30) }).map((m) => m.id)).toEqual(['med_v'])
  })
})

describe('animated images (TP-017, MI-006)', () => {
  it('loops the animation for as long as the clip lasts', () => {
    expect(animatedImageTime(0, 1_000_000)).toBe(0)
    expect(animatedImageTime(300_000, 1_000_000)).toBe(300_000)
    expect(animatedImageTime(2_300_000, 1_000_000)).toBe(300_000)
    expect(animatedImageTime(5, 0)).toBe(0)
  })

  it('resolves imageTime only for animated media, and direct export sees each frame as a new overlay', () => {
    const p = baseProject()
    const gif = { ...imageMedia('med_gif', 200, 200), path: '/tmp/a.gif', animation: { frames: 10, duration: 1_000_000 } }
    p.media[gif.id] = gif
    const vt = videoTrack(p)
    const still = addClip(p, { ...createClipForMedia(p.media.med_i, { trackId: vt, start: 0 }), duration: S(3) })
    const anim = addClip(p, { ...createClipForMedia(gif, { trackId: vt, start: S(3) }), duration: S(3) })
    expect(resolveFrame(p, S(1)).layers.find((l) => l.clipId === still.id)!.imageTime).toBeUndefined()
    expect(resolveFrame(p, S(3) + 300_000).layers.find((l) => l.clipId === anim.id)!.imageTime).toBe(300_000)
    expect(resolveFrame(p, S(4) + 300_000).layers.find((l) => l.clipId === anim.id)!.imageTime).toBe(300_000)
    // 2 output frames of the GIF at different loop times must not share an overlay.
    const plan = planDirect(2, (i) => resolveFrame(p, S(3) + i * 300_000), (i) => S(3) + i * 300_000)
    if (plan.ok) {
      const keys = new Set(plan.plan.overlays.map((o) => o.key))
      expect(keys.size).toBe(2)
    }
  })

  it('picks the frame showing at a loop time, with browser GIF delay rules', () => {
    expect(frameDelayUs(0)).toBe(100_000)
    expect(frameDelayUs(10_000)).toBe(100_000)
    expect(frameDelayUs(40_000)).toBe(40_000)
    expect(frameDelayUs(null)).toBe(100_000)
    const starts = [0, 100_000, 250_000]
    expect(frameIndexAt(starts, 300_000, 0)).toBe(0)
    expect(frameIndexAt(starts, 300_000, 99_999)).toBe(0)
    expect(frameIndexAt(starts, 300_000, 100_000)).toBe(1)
    expect(frameIndexAt(starts, 300_000, 299_999)).toBe(2)
    expect(frameIndexAt(starts, 300_000, 300_000)).toBe(0)
    expect(frameIndexAt([], 300_000, 1)).toBe(-1)
  })
})

describe('photo length preference', () => {
  afterEach(() => setDefaultImageDuration(DEFAULT_IMAGE_DURATION))
  it('new photo clips take the preferred length; invalid values are ignored', () => {
    setDefaultImageDuration(S(2))
    expect(createImageClip(imageMedia(), { trackId: 't', start: 0 }).duration).toBe(S(2))
    setDefaultImageDuration(-5)
    setDefaultImageDuration(Number.NaN)
    expect(defaultImageDuration()).toBe(S(2))
    expect(createImageClip(imageMedia(), { trackId: 't', start: 0 }, S(7)).duration).toBe(S(7))
  })
})

describe('export presets (EX-019)', () => {
  const project = { width: 1920, height: 1080, fps: 25 }
  const base = defaultExportSettings({ settings: { ...project, sampleRate: 48000 } }, { start: 0, end: S(5) })

  it('every built-in preset gives valid settings with only existing encoder options', () => {
    for (const preset of BUILT_IN_EXPORT_PRESETS) {
      const s = applyExportPreset(base, preset, project)
      expect(validateExportSettings({ ...s, outputPath: '/tmp/x' })).toEqual([])
      expect(normalizeSettings(s)).toEqual(s)
    }
  })

  it('vertical short video is 1080×1920 / 30 fps / H.264 / AAC', () => {
    const s = applyExportPreset(base, BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'builtin:vertical-1080p30')!, project)
    expect([s.width, s.height, s.fps, s.format, s.videoCodec, s.audioCodec]).toEqual([1080, 1920, 30, 'mp4', 'h264', 'aac'])
    expect(s.range).toEqual(base.range)
  })

  it('4K keeps the project aspect and frame rate; ProRes master is project size', () => {
    const k = applyExportPreset(base, BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'builtin:4k')!, { width: 1080, height: 1920, fps: 30 })
    expect([k.width, k.height, k.fps]).toEqual([2160, 3840, 30])
    const m = BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'builtin:prores-master')!
    const pr = applyExportPreset(base, m, project)
    expect([pr.format, pr.videoCodec, pr.audioCodec, pr.width, pr.fps]).toEqual(['mov', 'prores', 'pcm', 1920, 25])
    expect(resolutionChoiceFor(m)).toBe('project')
    expect(resolutionChoiceFor(BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'builtin:4k')!)).toBe('2160p')
  })

  it('saves the current settings as a preset that survives storage', () => {
    const s = normalizeSettings({ ...base, format: 'webm', videoCodec: 'vp9', audioCodec: 'opus', width: 1280, height: 720, fps: 50 })
    const preset = presetFromSettings('user:1', '  Web 720p  ', s)
    expect(preset.name).toBe('Web 720p')
    const [back] = sanitizeUserPresets(JSON.parse(JSON.stringify([preset])))
    const again = applyExportPreset(base, back, project)
    expect([again.format, again.videoCodec, again.width, again.height, again.fps]).toEqual(['webm', 'vp9', 1280, 720, 50])
    expect(sanitizeUserPresets([{ id: 'builtin:x', name: 'n', size: 'project', fps: 30, settings: {} }, null, { id: 'user:2', name: '', size: 'project', fps: 30, settings: {} }, 'junk'])).toEqual([])
    expect(sanitizeUserPresets('nope')).toEqual([])
  })
})

describe('import formats (MI-004)', () => {
  it('accepts camera and legacy containers', () => {
    for (const ext of ['avi', 'mpg', 'mpeg', 'ts', 'm2ts', 'mts', '3gp', 'mxf', 'flv', 'wmv', 'mkv', 'webm']) {
      expect(ALL_MEDIA_EXTENSIONS).toContain(ext)
      expect(mediaKindForPath(`/x/clip.${ext.toUpperCase()}`)).toBe('video')
    }
    expect(mediaKindForPath('/x/a.opus')).toBe('audio')
  })

  it('rewraps playable codecs and converts the rest, for containers Chromium cannot open', () => {
    const v = { hasVideo: true, hasAudio: true, kind: 'video' as const, audioCodec: 'aac' }
    expect(conversionReason({ ...v, path: '/a.mts', videoCodec: 'h264' })).toMatch(/rewrapped as MP4/)
    expect(conversionReason({ ...v, path: '/a.ts', videoCodec: 'hevc' })).toMatch(/rewrapped/)
    expect(conversionReason({ ...v, path: '/a.avi', videoCodec: 'mjpeg' })).toMatch(/converted to H.264/)
    expect(conversionReason({ ...v, path: '/a.wmv', videoCodec: 'wmv3' })).toMatch(/WMV3/)
    expect(conversionReason({ ...v, path: '/a.mkv', videoCodec: 'h264' })).toBeNull()
    expect(conversionReason({ ...v, path: '/a.mp4', videoCodec: 'h264' })).toBeNull()
  })
})

describe('preferences (PR-001)', () => {
  it('falls back to defaults for missing or invalid values and clamps ranges', () => {
    expect(sanitizePrefs(null)).toEqual(DEFAULT_PREFS)
    const p = sanitizePrefs({ autosaveIntervalSec: 2, photoDurationUs: 1e12, transitionDurationUs: 'x', snappingDefault: 'yes', autoProxyMinSize: 999, exportDefaultPreset: 7 })
    expect(p.autosaveIntervalSec).toBe(10)
    expect(p.photoDurationUs).toBe(600_000_000)
    expect(p.transitionDurationUs).toBe(DEFAULT_PREFS.transitionDurationUs)
    expect(p.snappingDefault).toBe(true)
    expect(p.autoProxyMinSize).toBe(DEFAULT_PREFS.autoProxyMinSize)
    expect(p.exportDefaultPreset).toBe('last')
  })

  it('auto-proxy picks large, HEVC and ProRes video only when enabled (PF-002)', () => {
    const on = { ...DEFAULT_PREFS, autoProxy: true, autoProxyMinSize: 1080 as const }
    const uhd = videoMedia('v4k', 5, { width: 3840, height: 2160, videoCodec: 'h264' })
    const hd = videoMedia('vhd', 5, { width: 1920, height: 1080, videoCodec: 'h264' })
    expect(autoProxyReason(uhd, DEFAULT_PREFS)).toBeNull()
    expect(autoProxyReason(uhd, on)).toMatch(/1080p/)
    expect(autoProxyReason(hd, on)).toBeNull()
    expect(autoProxyReason({ ...hd, videoCodec: 'hevc' }, on)).toMatch(/HEVC/)
    expect(autoProxyReason({ ...hd, videoCodec: 'hevc' }, { ...on, autoProxyHevc: false })).toBeNull()
    expect(autoProxyReason({ ...hd, videoCodec: 'prores' }, on)).toMatch(/ProRes/)
    expect(autoProxyReason({ ...uhd, proxyPath: '/p.mp4' }, on)).toBeNull()
    expect(autoProxyReason({ ...uhd, missing: true }, on)).toBeNull()
    expect(autoProxyReason(imageMedia('i', 6000, 4000), on)).toBeNull()
  })
})
