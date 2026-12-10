import { describe, expect, it } from 'vitest'
import { buildEncodeArgs, chooseVideoEncoder } from '../../src/main/export/ffmpegArgs'
import {
  companionAudioPath,
  defaultExportSettings,
  estimateSizeBytes,
  ffmetadataText,
  normalizeSettings,
  sanitizeChapters,
  videoCodecsFor,
  type ExportCapabilities,
  type ExportSettings
} from '../../src/shared/export'
import { chapterListText, chaptersFromMarkers, clipItems, markerItems } from '../../src/core/export/batchAndChapters'
import { addClip, createClipForMedia, createProject } from '../../src/core/index'

const project = { settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000 } }
const base = (o: Partial<ExportSettings> = {}): ExportSettings => normalizeSettings({ ...defaultExportSettings(project, { start: 0, end: 10_000_000 }), outputPath: '/tmp/out.mp4', ...o })
const linux: ExportCapabilities = { platform: 'linux', arch: 'x64', encoders: ['libx264', 'libx265', 'libvpx-vp9', 'aac', 'libopus'], hardware: [] }
const withAom: ExportCapabilities = { ...linux, encoders: [...linux.encoders, 'libaom-av1'] }
const withSvt: ExportCapabilities = { ...withAom, encoders: [...withAom.encoders, 'libsvtav1'] }
const video = { renderWidth: 1920, renderHeight: 1080, audioRawPath: '/tmp/a.f32' }
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

describe('AV1 export (EX-003)', () => {
  it('is offered only when FFmpeg has an AV1 encoder, prefers SVT-AV1', () => {
    expect(videoCodecsFor('mp4', linux.encoders)).not.toContain('av1')
    expect(videoCodecsFor('mp4', withAom.encoders)).toContain('av1')
    expect(videoCodecsFor('webm', withAom.encoders)).toEqual(['vp9', 'av1'])
    expect(videoCodecsFor('mov', withAom.encoders)).not.toContain('av1')
    expect(chooseVideoEncoder(base({ videoCodec: 'av1' }), withAom).encoder).toBe('libaom-av1')
    expect(chooseVideoEncoder(base({ videoCodec: 'av1' }), withSvt).encoder).toBe('libsvtav1')
    expect(() => buildEncodeArgs(base({ videoCodec: 'av1' }), linux, video, '/o.mp4')).toThrow(/AV1/)
  })
  it('builds constant-quality and bitrate args', () => {
    let a = buildEncodeArgs(base({ videoCodec: 'av1', quality: 'high' }), withAom, video, '/o.mp4').args
    expect(after(a, '-c:v')).toBe('libaom-av1')
    expect(after(a, '-crf')).toBe('30')
    expect(after(a, '-b:v')).toBe('0')
    expect(a).toContain('-row-mt')
    a = buildEncodeArgs(base({ videoCodec: 'av1', rateControl: 'bitrate', videoBitrateKbps: 5000 }), withSvt, video, '/o.mp4').args
    expect(after(a, '-c:v')).toBe('libsvtav1')
    expect(after(a, '-b:v')).toBe('5000k')
    expect(normalizeSettings(base({ format: 'mov', videoCodec: 'av1' })).videoCodec).toBe('h264')
  })
})

describe('chapters and title (EX-025)', () => {
  it('turns markers in the range into chapters with an Intro at 0', () => {
    const markers = [
      { id: 'a', time: 3_000_000, label: 'Setup', color: '#fff' },
      { id: 'b', time: 7_500_000, label: '', color: '#fff' },
      { id: 'c', time: 20_000_000, label: 'Outside', color: '#fff' }
    ]
    const ch = chaptersFromMarkers(markers, { start: 1_000_000, end: 11_000_000 })
    expect(ch).toEqual([
      { time: 0, title: 'Intro' },
      { time: 2_000_000, title: 'Setup' },
      { time: 6_500_000, title: 'Chapter 2' }
    ])
    expect(chapterListText(ch)).toBe('0:00 Intro\n0:02 Setup\n0:06 Chapter 2')
    expect(chapterListText([{ time: 3_725_000_000, title: 'Late' }])).toBe('1:02:05 Late')
  })
  it('sanitizes chapters, writes ffmetadata, maps chapters + title in MP4', () => {
    expect(sanitizeChapters([{ time: 5e6, title: ' B\nx ' }, { time: -1, title: 'bad' }, { time: 99e6, title: 'late' }, { time: 1e6, title: '' }], 10e6)).toEqual([
      { time: 0, title: 'Intro' },
      { time: 1e6, title: 'Chapter 2' },
      { time: 5e6, title: 'B x' }
    ])
    const meta = ffmetadataText(undefined, [{ time: 0, title: 'A=1;#' }, { time: 4e6, title: 'B' }], 10e6)
    expect(meta).toBe(';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=4000\ntitle=A\\=1\\;\\#\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=4000\nEND=10000\ntitle=B\n')
    const s = base({ chapters: [{ time: 0, title: 'A' }, { time: 4e6, title: 'B' }], title: 'My film', metadataFile: '/tmp/x.ffmeta' })
    const a = buildEncodeArgs(s, linux, video, '/o.mp4').args
    expect(a.slice(a.indexOf('ffmetadata') - 1, a.indexOf('ffmetadata') + 3)).toEqual(['-f', 'ffmetadata', '-i', '/tmp/x.ffmeta'])
    expect(after(a, '-map_chapters')).toBe('2')
    expect(after(a, '-metadata')).toBe('title=My film')
    // Formats without chapters drop them; a chapter-less file gets no metadata input.
    expect(normalizeSettings(base({ format: 'webm', chapters: [{ time: 0, title: 'A' }] })).chapters).toBeUndefined()
    expect(buildEncodeArgs(base({ title: 'x' }), linux, video, '/o.mp4').args).not.toContain('-map_chapters')
  })
})

describe('separate audio file (EX-011) and size estimate (EX-020)', () => {
  it('derives the companion path and keeps the option for video formats only', () => {
    expect(companionAudioPath('/a/b/My film.mp4', 'wav')).toBe('/a/b/My film.wav')
    expect(companionAudioPath('/a/b.c/clip', 'mp3')).toBe('/a/b.c/clip.mp3')
    expect(normalizeSettings(base({ companionAudio: 'wav' })).companionAudio).toBe('wav')
    expect(normalizeSettings(base({ format: 'mp3', companionAudio: 'wav' })).companionAudio).toBeNull()
    expect(normalizeSettings(base({ companionAudio: 'exe' as never })).companionAudio).toBeNull()
  })
  it('estimates size in quality and bitrate modes', () => {
    const q = estimateSizeBytes(base({ quality: 'high' }))!
    // 1080p30 H.264 "high" ≈ 0.12 bpp ≈ 7.5 Mbit/s → ~9–10 MB for 10 s with audio.
    expect(q / 1e6).toBeGreaterThan(5)
    expect(q / 1e6).toBeLessThan(15)
    expect(estimateSizeBytes(base({ quality: 'low' }))!).toBeLessThan(q)
    expect(estimateSizeBytes(base({ rateControl: 'bitrate', videoBitrateKbps: 8000, includeAudio: false }))).toBe(10_000_000)
    expect(estimateSizeBytes(base({ format: 'wav' }))).toBe(1_920_000)
    expect(estimateSizeBytes(base({ format: 'png' }))).toBeNull()
  })
})

describe('batch ranges (EX-031)', () => {
  it('one item per selected clip and per marker section', () => {
    const p = createProject('T')
    p.media.v = { id: 'v', kind: 'video', path: '/v.mp4', name: 'v.mp4', folderId: null, importedAt: '', fileSize: 1, fileMtimeMs: 0, duration: 20e6, width: 1920, height: 1080, fps: 30, hasVideo: true, hasAudio: false }
    const tr = p.tracks.find((t) => t.kind === 'video')!.id
    const a = addClip(p, { ...createClipForMedia(p.media.v, { trackId: tr, start: 0 }), duration: 3e6, name: 'Opening' })
    const b = addClip(p, { ...createClipForMedia(p.media.v, { trackId: tr, start: 5e6 }), duration: 2e6, name: 'Close' })
    expect(clipItems(p, [b.id, a.id])).toEqual([
      { start: 0, end: 3e6, label: '01 Opening' },
      { start: 5e6, end: 7e6, label: '02 Close' }
    ])
    expect(markerItems([{ id: 'm', time: 4e6, label: 'B', color: '#fff' }], { start: 0, end: 10e6 })).toEqual([
      { start: 0, end: 4e6, label: '01 Intro' },
      { start: 4e6, end: 10e6, label: '02 B' }
    ])
  })
})

describe('intra-frame proxies (PF-017)', () => {
  it('all-intra proxy args: GOP 1, no B-frames; normal proxies unchanged', async () => {
    const { jobArgs } = await import('../../src/main/media/jobs')
    const intra = jobArgs('proxy', 'video', { intra: true })
    expect(intra[intra.indexOf('-g') + 1]).toBe('1')
    expect(intra[intra.indexOf('-bf') + 1]).toBe('0')
    const gop = jobArgs('proxy', 'video')
    expect(gop[gop.indexOf('-g') + 1]).toBe('15')
    expect(gop).not.toContain('-bf')
  })
})
