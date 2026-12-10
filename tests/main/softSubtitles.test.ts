import { describe, expect, it } from 'vitest'
import { buildEncodeArgs } from '../../src/main/export/ffmpegArgs'
import { defaultExportSettings, normalizeSettings, type ExportCapabilities, type ExportSettings } from '../../src/shared/export'
import { softSubtitleExport } from '../../src/core/text/softSubtitles'
import { addSubtitleCue, createProject } from '../../src/core'

const project = { settings: { width: 1280, height: 720, fps: 30, sampleRate: 48000 } }
const base = (o: Partial<ExportSettings> = {}): ExportSettings => normalizeSettings({ ...defaultExportSettings(project, { start: 0, end: 4_000_000 }), outputPath: '/tmp/out.mp4', ...o })
const linux: ExportCapabilities = { platform: 'linux', arch: 'x64', encoders: ['libx264', 'libvpx-vp9', 'aac', 'libopus'], hardware: [] }

describe('soft subtitles (TX-053)', () => {
  it('normalizeSettings keeps subtitle text only for MP4 / MOV / WebM and never trusts a renderer path', () => {
    expect(base({ softSubtitles: '1\n00:00:00,000 --> 00:00:01,000\nHi\n' }).softSubtitles).toBeTruthy()
    expect(base({ format: 'gif', softSubtitles: 'x' }).softSubtitles).toBeUndefined()
    expect(base({ softSubtitles: '   ' }).softSubtitles).toBeUndefined()
    expect(base({ subtitlePath: '/etc/passwd' }).subtitlePath).toBeUndefined()
    expect(base({ softSubtitles: 'x', softSubtitlesLanguage: 'english' }).softSubtitlesLanguage).toBeUndefined()
    expect(base({ softSubtitles: 'x', softSubtitlesLanguage: 'eng' }).softSubtitlesLanguage).toBe('eng')
  })

  it('maps the SRT as a mov_text stream (MP4) or WebVTT (WebM)', () => {
    const s = { ...base(), subtitlePath: '/tmp/x.srt', softSubtitlesLanguage: 'eng' }
    const { args } = buildEncodeArgs(s, linux, { renderWidth: 1280, renderHeight: 720, audioRawPath: '/tmp/a.f32' }, '/tmp/out.mp4')
    const i = args.indexOf('/tmp/x.srt')
    expect(args[i - 1]).toBe('-i')
    expect(args[i - 2]).toBe('srt')
    expect(args.join(' ')).toContain('-map 2:s -c:s mov_text')
    expect(args.join(' ')).toContain('language=eng')
    const webm = buildEncodeArgs({ ...base({ format: 'webm', videoCodec: 'vp9' }), subtitlePath: '/tmp/x.srt' }, linux, { renderWidth: 1280, renderHeight: 720 }, '/tmp/out.webm').args
    expect(webm.join(' ')).toContain('-map 1:s -c:s webvtt')
    // No subtitles unless main set the path.
    expect(buildEncodeArgs(base(), linux, { renderWidth: 1280, renderHeight: 720 }, '/tmp/out.mp4').args.join(' ')).not.toContain('-c:s')
  })

  it('builds the SRT from the caption track and hides it for "soft only"', () => {
    const p = createProject('s')
    addSubtitleCue(p, 500_000, { text: 'Hello', duration: 1_000_000 })
    addSubtitleCue(p, 3_000_000, { text: 'Later', duration: 1_000_000 })
    const burned = softSubtitleExport(p, { start: 0, end: 5_000_000 }, 'burned')
    expect(burned.srt).toBeNull()
    const soft = softSubtitleExport(p, { start: 1_000_000, end: 5_000_000 }, 'soft')
    expect(soft.srt).toContain('00:00:00,000 --> 00:00:00,500\nHello')
    expect(soft.srt).toContain('00:00:02,000 --> 00:00:03,000\nLater')
    expect(soft.project.tracks.find((t) => t.subtitles)?.hidden).toBe(true)
    expect(p.tracks.find((t) => t.subtitles)?.hidden).toBeFalsy()
    const both = softSubtitleExport(p, { start: 0, end: 5_000_000 }, 'both')
    expect(both.project).toBe(p)
    expect(softSubtitleExport(p, { start: 6_000_000, end: 7_000_000 }, 'soft').srt).toBeNull()
  })
})
