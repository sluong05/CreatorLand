/**
 * Stream 2F export formats: GIF (palettegen/paletteuse), transparent exports
 * (PNG RGBA, ProRes 4444 yuva444p10le, VP9 yuva420p) and an embedded cover
 * picture (attached_pic). The argument lists are run through the bundled FFmpeg
 * with synthetic RGBA frames and the outputs are probed / decoded.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildEncodeArgs } from '../../src/main/export/ffmpegArgs'
import { buildPlan, defaultExportSettings, normalizeSettings, supportsAlpha, type ExportCapabilities, type ExportSettings } from '../../src/shared/export'

const req = createRequire(import.meta.url)
const ffmpeg = req('ffmpeg-static') as string
const ffprobe = (req('@ffprobe-installer/ffprobe') as { path: string }).path
const caps: ExportCapabilities = { platform: 'linux', arch: 'x64', encoders: ['libx264', 'libx265', 'libvpx-vp9', 'prores_ks', 'aac', 'libopus', 'libmp3lame', 'png', 'mjpeg', 'gif'], hardware: [] }
const mac: ExportCapabilities = { ...caps, platform: 'darwin', hardware: ['prores_videotoolbox', 'h264_videotoolbox'] }
const W = 64
const H = 48
const project = { settings: { width: W, height: H, fps: 10, sampleRate: 48000 } }
const dir = mkdtempSync(join(tmpdir(), 'cl-2f-export-'))
const settings = (o: Partial<ExportSettings>): ExportSettings => normalizeSettings({ ...defaultExportSettings(project, { start: 0, end: 1_000_000 }), outputPath: join(dir, 'x'), ...o })

/** `n` RGBA frames: a moving opaque red square on a transparent field. */
function frames(n: number): Buffer {
  const buf = Buffer.alloc(W * H * 4 * n)
  for (let f = 0; f < n; f++) {
    for (let y = 10; y < 30; y++) {
      for (let x = 5 + f * 2; x < 25 + f * 2; x++) {
        const o = f * W * H * 4 + (y * W + x) * 4
        buf[o] = 230
        buf[o + 1] = 20
        buf[o + 2] = 20
        buf[o + 3] = 255
      }
    }
  }
  return buf
}

function encode(s: ExportSettings, out: string, n: number): void {
  const plan = buildEncodeArgs(s, caps, { renderWidth: W, renderHeight: H }, out)
  const r = spawnSync(ffmpeg, plan.args, { input: frames(n) })
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.toString()}\n${plan.args.join(' ')}`)
}

function probe(file: string): { streams: { codec_name: string; pix_fmt?: string; nb_read_frames?: string; disposition?: { attached_pic: number }; tags?: Record<string, string> }[] } {
  const r = spawnSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-count_frames', '-show_streams', file])
  return JSON.parse(r.stdout.toString())
}

/** First decoded frame as RGBA (VP9 alpha needs the libvpx decoder). */
function decodeRgba(file: string, decoder?: string): Buffer {
  const r = spawnSync(ffmpeg, ['-v', 'error', ...(decoder ? ['-c:v', decoder] : []), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'])
  return r.stdout
}
const alphaAt = (px: Buffer, x: number, y: number) => px[(y * W + x) * 4 + 3]

describe('GIF export', () => {
  it('normalizes GIF settings: no audio, loop and dither defaults, odd sizes allowed', () => {
    const s = settings({ format: 'gif', includeAudio: true, width: 101, height: 75, gifLoop: -3 })
    expect(s.includeAudio).toBe(false)
    expect(s.gifLoop).toBe(0)
    expect(s.gifDither).toBe('sierra')
    expect([s.width, s.height]).toEqual([101, 75])
    expect(buildPlan(s, W, H).hasAudio).toBe(false)
  })

  it('builds one palette from all frames and loops; encodes the right frame count', () => {
    const s = settings({ format: 'gif', fps: 10, gifLoop: 0 })
    const out = join(dir, 'a.gif')
    const args = buildEncodeArgs(s, caps, { renderWidth: W, renderHeight: H, audioRawPath: '/tmp/a.f32' }, out).args
    const fc = args[args.indexOf('-filter_complex') + 1]
    expect(fc).toContain('palettegen')
    expect(fc).toContain('paletteuse=dither=sierra2_4a')
    expect(args).not.toContain('/tmp/a.f32')
    expect(args[args.indexOf('-loop') + 1]).toBe('0')
    encode(s, out, 10)
    const st = probe(out).streams[0]
    expect(st.codec_name).toBe('gif')
    expect(Number(st.nb_read_frames)).toBe(10)
  })

  it('play-once GIF writes loop count, bayer dither', () => {
    const s = settings({ format: 'gif', gifLoop: 1, gifDither: 'bayer' })
    const args = buildEncodeArgs(s, caps, { renderWidth: W, renderHeight: H }, join(dir, 'b.gif')).args
    expect(args[args.indexOf('-loop') + 1]).toBe('1')
    expect(args.join(' ')).toContain('dither=bayer')
  })
})

describe('transparent export', () => {
  it('alpha only survives for PNG, VP9 WebM and ProRes 4444 MOV', () => {
    expect(settings({ format: 'mp4', alpha: true }).alpha).toBe(false)
    expect(settings({ format: 'jpg', alpha: true }).alpha).toBe(false)
    expect(settings({ format: 'png', alpha: true }).alpha).toBe(true)
    expect(settings({ format: 'webm', alpha: true }).alpha).toBe(true)
    expect(settings({ format: 'mov', videoCodec: 'prores', proresProfile: 'hq', alpha: true }).alpha).toBe(false)
    expect(settings({ format: 'mov', videoCodec: 'prores', proresProfile: '4444', alpha: true }).alpha).toBe(true)
    expect(supportsAlpha({ format: 'mov', videoCodec: 'h264', proresProfile: '4444' })).toBe(false)
  })

  it('PNG keeps alpha 0 outside the picture', () => {
    const out = join(dir, 'still.png')
    encode(settings({ format: 'png', alpha: true }), out, 1)
    expect(probe(out).streams[0].pix_fmt).toBe('rgba')
    const px = decodeRgba(out)
    expect(alphaAt(px, 60, 45)).toBe(0)
    expect(alphaAt(px, 10, 20)).toBe(255)
  })

  it('ProRes 4444 with alpha uses prores_ks yuva444p10le (never VideoToolbox) and keeps alpha', () => {
    const s = settings({ format: 'mov', videoCodec: 'prores', proresProfile: '4444', alpha: true, includeAudio: false })
    expect(buildEncodeArgs(s, mac, { renderWidth: W, renderHeight: H }, '/tmp/x.mov').videoEncoder).toBe('prores_ks')
    const out = join(dir, 'alpha.mov')
    encode(s, out, 3)
    expect(probe(out).streams[0].pix_fmt).toBe('yuva444p12le')
    const px = decodeRgba(out)
    expect(alphaAt(px, 60, 45)).toBe(0)
    expect(alphaAt(px, 10, 20)).toBeGreaterThan(250)
  })

  it('WebM VP9 alpha (yuva420p, alpha_mode) keeps alpha', () => {
    const s = settings({ format: 'webm', alpha: true, includeAudio: false })
    const args = buildEncodeArgs(s, caps, { renderWidth: W, renderHeight: H }, '/tmp/x.webm').args
    expect(args.join(' ')).toContain('format=yuva420p')
    const out = join(dir, 'alpha.webm')
    encode(s, out, 3)
    expect(probe(out).streams[0].tags?.ALPHA_MODE ?? probe(out).streams[0].tags?.alpha_mode).toBe('1')
    const px = decodeRgba(out, 'libvpx-vp9')
    expect(alphaAt(px, 60, 45)).toBeLessThan(5)
    expect(alphaAt(px, 15, 20)).toBeGreaterThan(245)
  })

  it('letterbox padding is transparent for alpha exports', () => {
    const s = settings({ format: 'png', alpha: true, width: 100, height: 48 })
    const args = buildEncodeArgs(s, caps, { renderWidth: W, renderHeight: H }, '/tmp/x.png').args
    expect(args.join(' ')).toContain('color=black@0')
  })
})

describe('cover picture', () => {
  const cover = join(dir, 'cover.jpg')
  spawnSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x48', '-frames:v', '1', cover])

  it('is embedded in MP4 only; MOV / WebM keep it for the sidecar file', () => {
    expect(settings({ format: 'webm', coverImagePath: cover }).coverImagePath).toBeUndefined()
    expect(settings({ format: 'webm', coverImagePath: cover, coverSidecar: true }).coverImagePath).toBe(cover)
    expect(settings({ format: 'gif', coverImagePath: cover, coverSidecar: true }).coverImagePath).toBeUndefined()
    expect(settings({ format: 'mp4', coverImagePath: cover }).coverImagePath).toBe(cover)
    const mov = buildEncodeArgs(settings({ format: 'mov', coverImagePath: cover, coverSidecar: true }), caps, { renderWidth: W, renderHeight: H }, '/tmp/x.mov').args
    expect(mov).not.toContain(cover)
  })

  for (const format of ['mp4'] as const) {
    it(`${format}: attached_pic stream after the video, codec options only on stream 0`, () => {
      const s = settings({ format, coverImagePath: cover, includeAudio: false })
      const plan = buildEncodeArgs(s, caps, { renderWidth: W, renderHeight: H }, '/tmp/x')
      expect(plan.args).toContain('-c:v:0')
      expect(plan.args).not.toContain('-c:v')
      expect(plan.args[plan.args.indexOf('-disposition:v:1') + 1]).toBe('attached_pic')
      const out = join(dir, `cover.${format}`)
      encode(s, out, 4)
      expect(existsSync(out) && statSync(out).size > 0).toBe(true)
      const streams = probe(out).streams
      expect(streams[0].codec_name).toBe('h264')
      expect(streams[1].disposition?.attached_pic).toBe(1)
      expect(streams[1].codec_name).toBe('mjpeg')
    })
  }
})
