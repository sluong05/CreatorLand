import { describe, expect, it } from 'vitest'
import { addSubtitleCue } from '@core/text/subtitles'
import { defaultExportSettings, normalizeSettings, validateExportSettings, type ExportSettings } from '@shared/export'
import { applyExportPreset, BUILT_IN_EXPORT_PRESETS, socialBitrateKbps, socialFps, SOCIAL_TARGETS } from '@shared/exportPresets'
import { captionsOutsideSafeArea, fitCaptionsForPlatform, socialChecks } from '@renderer/features/export/socialChecks'
import type { Project } from '@core/model/types'
import { S, baseProject } from './fixtures'

const reels = BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'builtin:instagram-reels')!
const tiktok = BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'builtin:tiktok')!

function vertical(fps = 30, seconds = 20): Project {
  const p = baseProject()
  p.settings = { ...p.settings, width: 1080, height: 1920, fps }
  addSubtitleCue(p, 0, { text: 'first', duration: S(2) })
  addSubtitleCue(p, S(3), { text: 'second', duration: S(2) })
  // Something to make the timeline the right length is not needed: checks use the export range.
  void seconds
  return p
}

function settingsFor(p: Project, preset = reels, seconds = 20): ExportSettings {
  const base = defaultExportSettings(p, { start: 0, end: S(seconds) })
  return { ...applyExportPreset(base, preset, p.settings), outputPath: '/tmp/x.mp4' }
}

describe('Reels / TikTok presets', () => {
  it('give an upload-ready H.264 MP4 at 1080×1920 with AAC at -14 LUFS', () => {
    for (const preset of [reels, tiktok]) {
      const s = settingsFor(vertical(30), preset)
      expect([s.format, s.videoCodec, s.width, s.height, s.fps, s.audioCodec, s.sampleRate, s.loudnessTarget]).toEqual(['mp4', 'h264', 1080, 1920, 30, 'aac', 48_000, -14])
      expect([s.rateControl, s.videoBitrateKbps]).toEqual(['bitrate', 14_000])
      expect(validateExportSettings(s)).toEqual([])
      expect(normalizeSettings(s)).toEqual(s)
    }
    expect(SOCIAL_TARGETS.map((t) => t.presetId)).toEqual([reels.id, tiktok.id])
  })

  it('keep 59.94 fps footage at 59.94 with a higher bitrate, and bring 120 fps into range', () => {
    const s = settingsFor(vertical(59.94))
    expect([s.fps, s.videoBitrateKbps]).toEqual([59.94, 20_000])
    expect(socialFps(119.88)).toBe(59.94)
    expect(socialFps(240)).toBe(60)
    expect(socialFps(15)).toBe(30)
    expect(socialFps(25)).toBe(25)
    expect(socialBitrateKbps(30)).toBeLessThan(socialBitrateKbps(60))
    expect(socialBitrateKbps(60)).toBeLessThanOrEqual(25_000)
  })

  it('never carry transparency', () => {
    const p = vertical()
    const base = { ...defaultExportSettings(p, { start: 0, end: S(5) }), format: 'webm' as const, videoCodec: 'vp9' as const, alpha: true }
    expect(applyExportPreset(normalizeSettings(base), reels, p.settings).alpha).toBeFalsy()
  })
})

describe('upload checks', () => {
  const opts = { captionMode: 'burned' as const, estimatedBytes: 50e6 }
  const level = (checks: ReturnType<typeof socialChecks>, id: string) => checks.find((c) => c.id === id)?.level

  it('default captions (near the bottom) are flagged; after the fix a 9:16 project passes everything', () => {
    const p = vertical()
    const s = settingsFor(p)
    expect(socialChecks(p, s, 'reels', opts).filter((c) => c.level !== 'ok').map((c) => c.id)).toEqual(['captions'])
    fitCaptionsForPlatform(p, s, 'reels')
    expect(socialChecks(p, s, 'reels', opts).filter((c) => c.level !== 'ok')).toEqual([])
  })

  it('flags captions under the app buttons and moves them up', () => {
    const p = vertical()
    for (const c of Object.values(p.clips)) if (c.type === 'text') c.visual.transform.y = 0.9
    const s = settingsFor(p)
    expect(captionsOutsideSafeArea(p, s, 'reels')).toHaveLength(2)
    const cap = socialChecks(p, s, 'reels', opts).find((c) => c.id === 'captions')!
    expect([cap.level, cap.fix]).toEqual(['warn', 'fit-captions'])
    expect(fitCaptionsForPlatform(p, s, 'reels')).toBe(2)
    expect(captionsOutsideSafeArea(p, s, 'reels')).toHaveLength(0)
    for (const c of Object.values(p.clips)) if (c.type === 'text') expect(c.visual.transform.y).toBeCloseTo(0.72, 5)
    // TikTok's right-hand buttons: a caption hard right is flagged.
    for (const c of Object.values(p.clips)) if (c.type === 'text') c.visual.transform.x = 0.9
    expect(captionsOutsideSafeArea(p, s, 'tiktok')).toHaveLength(2)
  })

  it('maps captions through the letterbox of a 16:9 project and warns about black bars', () => {
    const p = vertical()
    p.settings = { ...p.settings, width: 1920, height: 1080 }
    // Bottom of a 16:9 canvas lands mid-frame in 9:16, inside the safe area.
    for (const c of Object.values(p.clips)) if (c.type === 'text') c.visual.transform.y = 0.95
    const s = settingsFor(p)
    expect(level(socialChecks(p, s, 'tiktok', opts), 'size')).toBe('warn')
    expect(captionsOutsideSafeArea(p, s, 'tiktok')).toHaveLength(0)
  })

  it('refuses what the platforms refuse and warns about long or silent videos', () => {
    const p = vertical()
    expect(level(socialChecks(p, settingsFor(p, tiktok, 11 * 60), 'tiktok', opts), 'length')).toBe('error')
    expect(level(socialChecks(p, settingsFor(p, tiktok, 4 * 60), 'tiktok', opts), 'length')).toBe('warn')
    expect(level(socialChecks(p, settingsFor(p, reels, 4 * 60), 'reels', opts), 'length')).toBe('warn')
    expect(level(socialChecks(p, settingsFor(p, reels, 2), 'reels', opts), 'length')).toBe('error')
    const s = settingsFor(p)
    expect(level(socialChecks(p, { ...s, fps: 120 }, 'reels', opts), 'fps')).toBe('error')
    expect(level(socialChecks(p, { ...s, format: 'webm', videoCodec: 'vp9' }, 'reels', opts), 'format')).toBe('error')
    expect(level(socialChecks(p, { ...s, videoBitrateKbps: 40_000 }, 'reels', opts), 'bitrate')).toBe('warn')
    expect(level(socialChecks(p, s, 'reels', { ...opts, estimatedBytes: 5 * 1024 ** 3 }), 'filesize')).toBe('error')
    expect(level(socialChecks(p, { ...s, includeAudio: false }, 'reels', opts), 'audio')).toBe('warn')
    expect(level(socialChecks(p, s, 'reels', { ...opts, captionMode: 'soft' }), 'captions')).toBe('warn')
    const bare = vertical()
    for (const id of Object.keys(bare.clips)) delete bare.clips[id]
    expect(level(socialChecks(bare, settingsFor(bare), 'reels', opts), 'captions')).toBe('info')
  })
})
