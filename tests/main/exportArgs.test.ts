import { describe, expect, it } from 'vitest'
import { buildEncodeArgs, chooseVideoEncoder, queuedEncodeInputs } from '../../src/main/export/ffmpegArgs'
import { parseEncoders } from '../../src/main/export/encoders'
import { EtaEstimator } from '../../src/main/export/eta'
import { addToHistory } from '../../src/main/export/history'
import {
  buildPlan,
  defaultExportSettings,
  exactFps,
  formatEta,
  fpsRational,
  frameCountFor,
  frameOffsetUs,
  normalizeSettings,
  sizeForPreset,
  validateExportSettings,
  type ExportCapabilities,
  type ExportJob,
  type ExportSettings
} from '../../src/shared/export'

const project = { settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000 } }
const base = (o: Partial<ExportSettings> = {}): ExportSettings => normalizeSettings({ ...defaultExportSettings(project, { start: 0, end: 4_000_000 }), outputPath: '/tmp/out.mp4', ...o })
const linux: ExportCapabilities = { platform: 'linux', arch: 'x64', encoders: ['libx264', 'libx265', 'libvpx-vp9', 'prores_ks', 'aac', 'libopus', 'libmp3lame', 'png', 'mjpeg'], hardware: [] }
const mac: ExportCapabilities = { platform: 'darwin', arch: 'arm64', encoders: [...linux.encoders, 'h264_videotoolbox', 'hevc_videotoolbox', 'prores_videotoolbox'], hardware: ['h264_videotoolbox', 'hevc_videotoolbox', 'prores_videotoolbox'] }
const macNoHw: ExportCapabilities = { ...mac, hardware: [] }
const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]
/** Value of the LAST occurrence (output options come after input options). */
const last = (args: string[], flag: string) => args[args.lastIndexOf(flag) + 1]

describe('export settings helpers', () => {
  it('maps frame rates to exact rationals', () => {
    expect(fpsRational(30)).toBe('30/1')
    expect(fpsRational(29.97)).toBe('30000/1001')
    expect(fpsRational(23.976)).toBe('24000/1001')
    expect(fpsRational(59.94)).toBe('60000/1001')
    expect(fpsRational(12.5)).toBe('12500/1000')
    expect(exactFps(29.97)).toBeCloseTo(29.97003, 4)
  })

  it('counts frames and places them on the frame grid', () => {
    expect(frameCountFor({ start: 0, end: 4_000_000 }, 30)).toBe(120)
    expect(frameCountFor({ start: 1_000_000, end: 2_000_000 }, 30)).toBe(30)
    expect(frameCountFor({ start: 0, end: 1_000_000 }, 29.97)).toBe(30)
    expect(frameCountFor({ start: 0, end: 10 }, 30)).toBe(1)
    expect(frameOffsetUs(1, 30)).toBe(33_333)
    expect(frameOffsetUs(30, 30)).toBe(1_000_000)
    expect(frameOffsetUs(30_000, 29.97)).toBe(1_001_000_000)
  })

  it('sizes presets by the short side and keeps the project aspect', () => {
    expect(sizeForPreset(1920, 1080, 720)).toEqual({ width: 1280, height: 720 })
    expect(sizeForPreset(1920, 1080, 2160)).toEqual({ width: 3840, height: 2160 })
    expect(sizeForPreset(1080, 1920, 1080)).toEqual({ width: 1080, height: 1920 })
    expect(sizeForPreset(1080, 1080, 480)).toEqual({ width: 480, height: 480 })
    expect(sizeForPreset(2560, 1080, 480)).toEqual({ width: 1138, height: 480 })
  })

  it('normalizes codecs per container and even sizes', () => {
    const s = normalizeSettings({ ...base(), format: 'webm', videoCodec: 'h264', audioCodec: 'aac', width: 1281, height: 721 })
    expect(s.videoCodec).toBe('vp9')
    expect(s.audioCodec).toBe('opus')
    expect(s.width % 2).toBe(0)
    expect(s.height % 2).toBe(0)
    expect(normalizeSettings({ ...base(), format: 'png', width: 641, height: 361 }).width).toBe(641)
    expect(normalizeSettings({ ...base(), format: 'mp4', videoCodec: 'prores' }).videoCodec).toBe('h264')
  })

  it('validates settings', () => {
    expect(validateExportSettings(base())).toEqual([])
    expect(validateExportSettings({ ...base(), range: { start: 5, end: 5 } })).toContain('Export range is empty')
    expect(validateExportSettings({ ...base(), width: 8 })).toContain('Resolution must be at least 16×16')
    expect(validateExportSettings({ ...base(), outputPath: '' })).toContain('Choose where to save the export')
    expect(validateExportSettings({ ...base(), sampleRate: 12345 })).toContain('Unsupported sample rate')
  })

  it('plans video, audio-only and single-frame exports', () => {
    const v = buildPlan(base(), 1920, 1080)
    expect(v).toMatchObject({ hasVideo: true, hasAudio: true, frames: 120, audioFrames: 192_000, renderScale: 1 })
    const a = buildPlan(base({ format: 'wav' }), 1920, 1080)
    expect(a).toMatchObject({ hasVideo: false, hasAudio: true, frames: 0, audioFrames: 192_000 })
    const img = buildPlan(base({ format: 'png', frameMode: 'single' }), 1920, 1080)
    expect(img).toMatchObject({ hasVideo: true, hasAudio: false, frames: 1 })
    expect(buildPlan(base({ width: 1280, height: 720 }), 1920, 1080).renderScale).toBeCloseTo(2 / 3)
    // Letterboxed square output renders at the fitting scale.
    expect(buildPlan(base({ width: 1080, height: 1080 }), 1920, 1080).renderScale).toBeCloseTo(1080 / 1920)
    // Audio length equals the video length (whole frames).
    expect(buildPlan(base({ fps: 29.97, range: { start: 0, end: 1_000_000 } }), 1920, 1080).audioFrames).toBe(Math.round((30 / (30000 / 1001)) * 48000))
  })

  it('formats ETAs', () => {
    expect(formatEta(null)).toBe('—')
    expect(formatEta(65)).toBe('1:05')
    expect(formatEta(3723)).toBe('1:02:03')
  })
})

describe('encoder choice', () => {
  it('uses VideoToolbox on Apple Silicon when requested and working', () => {
    expect(chooseVideoEncoder(base(), mac).encoder).toBe('h264_videotoolbox')
    expect(chooseVideoEncoder(base({ videoCodec: 'hevc' }), mac).encoder).toBe('hevc_videotoolbox')
    expect(chooseVideoEncoder(base({ format: 'mov', videoCodec: 'prores' }), mac).encoder).toBe('prores_videotoolbox')
    expect(chooseVideoEncoder(base({ hardware: false }), mac).encoder).toBe('libx264')
  })

  it('falls back to software with a note when hardware is unavailable', () => {
    const c = chooseVideoEncoder(base(), macNoHw)
    expect(c.encoder).toBe('libx264')
    expect(c.notes[0]).toMatch(/h264_videotoolbox unavailable/)
    expect(chooseVideoEncoder(base(), linux).notes).toEqual([])
    expect(chooseVideoEncoder(base({ format: 'mov', videoCodec: 'prores' }), linux).encoder).toBe('prores_ks')
  })
})

describe('ffmpeg arguments', () => {
  const video = { renderWidth: 1920, renderHeight: 1080, audioRawPath: '/tmp/a.f32' }

  it('builds H.264 + AAC MP4 from raw RGBA + float audio', () => {
    const p = buildEncodeArgs(base(), linux, video, '/tmp/out.mp4')
    const a = p.args
    expect(a.slice(a.indexOf('-f'), a.indexOf('pipe:0') + 1)).toEqual(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1920x1080', '-r', '30/1', '-i', 'pipe:0'])
    expect(a).toContain('/tmp/a.f32')
    expect(after(a, '-c:v')).toBe('libx264')
    expect(after(a, '-crf')).toBe('18')
    expect(after(a, '-vf')).toBe('scale=out_color_matrix=bt709:out_range=tv:flags=bicubic,format=yuv420p')
    expect(after(a, '-colorspace')).toBe('bt709')
    expect(after(a, '-c:a')).toBe('aac')
    expect(after(a, '-b:a')).toBe('256k')
    expect(last(a, '-ar')).toBe('48000')
    expect(a).toContain('+faststart')
    expect(a.at(-1)).toBe('/tmp/out.mp4')
    expect(a).not.toContain('-shortest')
    expect(p.summary).toBe('MP4 · H.264 (libx264) · 1920×1080 · 30 fps · AAC 48 kHz')
  })

  it('uses VideoToolbox constant quality / bitrate on a Mac', () => {
    let a = buildEncodeArgs(base({ quality: 'best' }), mac, video, '/o.mp4').args
    expect(after(a, '-c:v')).toBe('h264_videotoolbox')
    expect(after(a, '-q:v')).toBe('85')
    expect(after(a, '-allow_sw')).toBe('0')
    a = buildEncodeArgs(base({ rateControl: 'bitrate', videoBitrateKbps: 8000 }), mac, video, '/o.mp4').args
    expect(after(a, '-b:v')).toBe('8000k')
    expect(a).not.toContain('-q:v')
    a = buildEncodeArgs(base({ videoCodec: 'hevc' }), mac, video, '/o.mp4').args
    expect(after(a, '-c:v')).toBe('hevc_videotoolbox')
    expect(after(a, '-tag:v')).toBe('hvc1')
  })

  it('software bitrate mode sets VBV limits', () => {
    const a = buildEncodeArgs(base({ rateControl: 'bitrate', videoBitrateKbps: 10000 }), linux, video, '/o.mp4').args
    expect(after(a, '-b:v')).toBe('10000k')
    expect(after(a, '-maxrate')).toBe('15000k')
    expect(after(a, '-bufsize')).toBe('20000k')
    expect(a).not.toContain('-crf')
  })

  it('ProRes MOV uses 10-bit 4:2:2 (4:4:4 for 4444) and PCM audio', () => {
    let a = buildEncodeArgs(base({ format: 'mov', videoCodec: 'prores', audioCodec: 'pcm', bitDepth: 24 }), linux, video, '/o.mov').args
    expect(after(a, '-c:v')).toBe('prores_ks')
    expect(after(a, '-profile:v')).toBe('3')
    expect(after(a, '-vf')).toContain('format=yuv422p10le')
    expect(after(a, '-c:a')).toBe('pcm_s24le')
    a = buildEncodeArgs(base({ format: 'mov', videoCodec: 'prores', proresProfile: '4444' }), linux, video, '/o.mov').args
    expect(after(a, '-vf')).toContain('format=yuv444p10le')
  })

  it('WebM uses VP9 constant quality + Opus', () => {
    const a = buildEncodeArgs(base({ format: 'webm' }), linux, video, '/o.webm').args
    expect(after(a, '-c:v')).toBe('libvpx-vp9')
    expect(after(a, '-crf')).toBe('28')
    expect(after(a, '-b:v')).toBe('0')
    expect(after(a, '-c:a')).toBe('libopus')
    expect(after(a, '-f')).toBe('rawvideo')
    expect(a[a.length - 2]).toBe('webm')
  })

  it('NTSC frame rates are exact', () => {
    const a = buildEncodeArgs(base({ fps: 29.97 }), linux, video, '/o.mp4').args
    expect(after(a, '-r')).toBe('30000/1001')
  })

  it('letterboxes when the output aspect differs from the project', () => {
    const a = buildEncodeArgs(base({ width: 1080, height: 1080 }), linux, { renderWidth: 1080, renderHeight: 608 }, '/o.mp4').args
    expect(after(a, '-vf')).toMatch(/^pad=1080:1080:\(ow-iw\)\/2:\(oh-ih\)\/2:color=black,/)
  })

  it('audio-only MP3 and WAV have no video input', () => {
    let p = buildEncodeArgs(base({ format: 'mp3', sampleRate: 44100, audioBitrateKbps: 512 }), linux, { audioRawPath: '/a' }, '/o.mp3')
    expect(p.args).not.toContain('pipe:0')
    expect(after(p.args, '-c:a')).toBe('libmp3lame')
    expect(after(p.args, '-b:a')).toBe('320k')
    expect(last(p.args, '-ar')).toBe('44100')
    p = buildEncodeArgs(base({ format: 'wav', channels: 1 }), linux, { audioRawPath: '/a' }, '/o.wav')
    expect(after(p.args, '-c:a')).toBe('pcm_s16le')
    expect(after(p.args, '-af')).toBe('pan=mono|c0=0.5*c0+0.5*c1')
    expect(p.summary).toBe('WAV · 48 kHz · mono · 16-bit')
  })

  it('PNG / JPG frames: single frame or numbered sequence, never audio', () => {
    let a = buildEncodeArgs(base({ format: 'png', frameMode: 'single' }), linux, video, '/o.png').args
    expect(after(a, '-c:v')).toBe('png')
    expect(last(a, '-pix_fmt')).toBe('rgb24')
    expect(after(a, '-frames:v')).toBe('1')
    expect(a).not.toContain('/tmp/a.f32')
    a = buildEncodeArgs(base({ format: 'jpg', frameMode: 'sequence', jpgQuality: 100 }), linux, video, '/o_%05d.jpg').args
    expect(after(a, '-c:v')).toBe('mjpeg')
    expect(after(a, '-q:v')).toBe('2')
    expect(after(a, '-start_number')).toBe('1')
  })

  it('never uses a shell-sensitive string: output path is one argument', () => {
    const a = buildEncodeArgs(base(), linux, video, '/tmp/my movie; rm -rf ~.mp4').args
    expect(a.at(-1)).toBe('/tmp/my movie; rm -rf ~.mp4')
  })
})

describe('encoder list parsing', () => {
  it('reads encoder names after the legend', () => {
    const out = `Encoders:
 V..... = Video
 ------
 V....D libx264              libx264 H.264
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)
 A....D aac                  AAC (Advanced Audio Coding)
`
    expect(parseEncoders(out)).toEqual(['libx264', 'h264_videotoolbox', 'aac'])
  })
})

describe('ETA', () => {
  it('estimates remaining time from recent throughput', () => {
    const e = new EtaEstimator(5000)
    expect(e.eta(100)).toBeNull()
    for (let i = 0; i <= 10; i++) e.update(i * 10, i * 1000) // 10 frames/s
    expect(e.rate()).toBeCloseTo(10)
    expect(e.eta(300)).toBeCloseTo(20)
    // Speeds up: the window forgets old samples.
    for (let i = 11; i <= 20; i++) e.update(100 + (i - 10) * 30, i * 1000)
    expect(e.rate()).toBeCloseTo(30)
  })
})

describe('history', () => {
  it('keeps newest first, replaces by id, caps at 100', () => {
    const job = (id: string) => ({ id }) as ExportJob
    let h: ExportJob[] = []
    for (let i = 0; i < 105; i++) h = addToHistory(h, job(String(i)))
    expect(h).toHaveLength(100)
    expect(h[0].id).toBe('104')
    h = addToHistory(h, job('50'))
    expect(h[0].id).toBe('50')
    expect(h.filter((j) => j.id === '50')).toHaveLength(1)
  })
})

describe('GPU export muxing', () => {
  it('copies the WebCodecs stream at a constant rate, tags its colours and adds the audio', () => {
    const plan = buildEncodeArgs(base({ fps: 59.94 }), mac, { renderWidth: 1920, renderHeight: 1080, audioRawPath: '/tmp/a.f32', encoded: { codec: 'h264', hardware: true, color: { primaries: 1, transfer: 1, matrix: 1, fullRange: true } } }, '/tmp/out.mp4')
    const a = plan.args
    expect(a.slice(a.indexOf('-f'), a.indexOf('pipe:0') + 1)).toEqual(['-f', 'h264', '-framerate', '60000/1001', '-r', '60000/1001', '-i', 'pipe:0'])
    expect(after(a, '-c:v')).toBe('copy')
    expect(after(a, '-bsf:v')).toBe('h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=1')
    expect(a).not.toContain('-vf')
    expect(a).toContain('1:a')
    expect(plan.videoEncoder).toBe('webcodecs_h264_hw')
    expect(plan.summary).toContain('GPU + hardware encoder')
    const hevc = buildEncodeArgs(base({ videoCodec: 'hevc', format: 'mov' }), mac, { renderWidth: 1920, renderHeight: 1080, encoded: { codec: 'hevc', hardware: true, color: { primaries: 1, transfer: 1, matrix: 1, fullRange: false } } }, '/tmp/out.mov').args
    expect(after(hevc, '-bsf:v')).toMatch(/^hevc_metadata=/)
    expect(after(hevc, '-tag:v')).toBe('hvc1')
  })
})

describe('queued job summary', () => {
  // The queue showed "no audio" for exports that had audio: the summary was built before the mix existed.
  const queued = (s: ExportSettings, caps = mac) => buildEncodeArgs(s, caps, queuedEncodeInputs(buildPlan(s, 1920, 1080), s), '/tmp/out.mp4').summary
  it('says the export has audio when audio is included', () => {
    expect(queued(base({ includeAudio: true, fps: 60 }))).toContain('AAC 48 kHz')
    expect(queued(base({ includeAudio: true }))).not.toContain('no audio')
  })
  it('says no audio only when audio is off', () => {
    expect(queued(base({ includeAudio: false }))).toContain('no audio')
  })
  it('re-enabling audio after turning it off is reflected', () => {
    const off = base({ includeAudio: false })
    const on = normalizeSettings({ ...off, includeAudio: true })
    expect(queued(on)).toContain('AAC')
  })
})
