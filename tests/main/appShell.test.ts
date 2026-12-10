/**
 * Stream 1H main-process parts: cache sizes / clearing (PR-003) and importing
 * legacy containers through the conversion queue (MI-004).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { CACHE_CATEGORIES, cacheStats, clearCache, diskUsage, isCacheCategory } from '../../src/main/media/cacheAdmin'
import { MediaJobQueue } from '../../src/main/media/jobs'
import { probeMedia } from '../../src/main/media/probe'
import { validateMediaPath } from '../../src/main/media/pathPolicy'
import { MP4_COPYABLE_VIDEO } from '../../src/shared/mediaSupport'

const dir = mkdtempSync(join(tmpdir(), 'cl-appshell-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const tag = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']

describe('cache admin', () => {
  const root = join(dir, 'fakecache')
  beforeAll(() => {
    mkdirSync(join(root, 'thumbs', 'k1'), { recursive: true })
    writeFileSync(join(root, 'thumbs', 'k1', '0.jpg'), Buffer.alloc(1000))
    writeFileSync(join(root, 'thumbs', 'k1', '1.jpg'), Buffer.alloc(500))
    mkdirSync(join(root, 'posters'), { recursive: true })
    writeFileSync(join(root, 'posters', 'p.jpg'), Buffer.alloc(200))
    mkdirSync(join(root, 'pcm'), { recursive: true })
    writeFileSync(join(root, 'pcm', 'a.s16le'), Buffer.alloc(4000))
    mkdirSync(join(root, 'proxies'), { recursive: true })
    writeFileSync(join(root, 'proxies', 'x.mp4'), Buffer.alloc(300))
    mkdirSync(join(root, 'library-stickers'), { recursive: true })
    writeFileSync(join(root, 'library-stickers', 's.png'), Buffer.alloc(50))
  })

  it('measures each category', async () => {
    expect(await diskUsage(join(root, 'thumbs'))).toEqual({ bytes: 1500, files: 2 })
    expect(await diskUsage(join(root, 'nope'))).toEqual({ bytes: 0, files: 0 })
    const stats = await cacheStats(root)
    const by = Object.fromEntries(stats.map((s) => [s.id, s.bytes]))
    expect(by).toMatchObject({ thumbnails: 1700, audio: 4000, proxies: 300, waveforms: 0, converted: 0 })
    expect(stats.map((s) => s.id)).toEqual(CACHE_CATEGORIES.map((c) => c.id))
  })

  it('clears only the chosen categories, keeps the folders, skips busy ones and never touches library assets', async () => {
    const r = await clearCache(['thumbnails', 'proxies'], { root, busy: (c) => (c === 'proxies' ? 'a media job is running' : null) })
    expect(r.freed).toBe(1700)
    expect(r.skipped).toEqual([{ id: 'proxies', reason: 'a media job is running' }])
    expect(readdirSync(join(root, 'thumbs'))).toEqual([])
    expect(existsSync(join(root, 'posters'))).toBe(true)
    expect(existsSync(join(root, 'proxies', 'x.mp4'))).toBe(true)
    expect(existsSync(join(root, 'pcm', 'a.s16le'))).toBe(true)
    const all = await clearCache(CACHE_CATEGORIES.map((c) => c.id), { root })
    expect(all.freed).toBe(4300)
    expect(existsSync(join(root, 'library-stickers', 's.png'))).toBe(true)
    expect((await cacheStats(root)).every((s) => s.bytes === 0)).toBe(true)
  })

  it('validates category names', () => {
    expect(isCacheCategory('thumbnails')).toBe(true)
    expect(isCacheCategory('../')).toBe(false)
    expect(isCacheCategory(3)).toBe(false)
  })
})

/**
 * The Linux static FFmpeg/ffprobe builds used in CI crash (SIGSEGV) on any
 * MPEG-TS input, so .ts/.mts/.m2ts are covered only where the bundled tools
 * can read them (the macOS app bundles other builds).
 */
function bundledReadsMpegTs(path: string): boolean {
  try {
    execFileSync(binaryPaths().ffprobe!, ['-v', 'error', '-show_format', path], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

describe('legacy containers (MI-004)', () => {
  const sys = (args: string[]) => execFileSync(existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', ...args])
  const files = {
    flv: join(dir, 'stream.flv'),
    avi: join(dir, 'old.avi'),
    wmv: join(dir, 'clip.wmv'),
    mpg: join(dir, 'dvd.mpg'),
    mxf: join(dir, 'cam.mxf'),
    gp: join(dir, 'phone.3gp'),
    mts: join(dir, 'cam.mts')
  }
  beforeAll(() => {
    sys(['-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', '-c:a', 'aac', files.flv])
    sys(['-c:v', 'mjpeg', '-c:a', 'pcm_s16le', files.avi])
    sys(['-c:v', 'wmv2', '-c:a', 'wmav2', files.wmv])
    sys(['-c:v', 'mpeg2video', '-c:a', 'mp2', '-f', 'vob', files.mpg])
    sys(['-c:v', 'mpeg2video', '-c:a', 'pcm_s16le', '-ar', '48000', files.mxf])
    sys(['-vf', 'format=yuv420p', '-c:v', 'libx264', '-c:a', 'aac', files.gp])
    sys(['-vf', 'format=yuv420p', ...tag, '-c:v', 'libx264', '-c:a', 'ac3', '-f', 'mpegts', files.mts])
  }, 60_000)

  const cases = (): [string, boolean][] => [
    [files.flv, true],
    [files.avi, false],
    [files.wmv, false],
    [files.mpg, false],
    [files.mxf, false],
    [files.gp, true],
    ...(bundledReadsMpegTs(files.mts) ? ([[files.mts, true]] as [string, boolean][]) : [])
  ]

  it('accepts the files and flags them for conversion', async () => {
    for (const [f, copy] of cases()) {
      expect(await validateMediaPath(f)).toBe(f)
      const p = await probeMedia(f)
      expect(p.kind).toBe('video')
      expect(p.conversionNote, f).toMatch(copy ? /rewrapped as MP4/ : /converted to H.264/)
      expect(p.duration).toBeGreaterThan(1_500_000)
    }
  })

  it('rewraps H.264 without re-encoding and converts MJPEG / WMV / MPEG-2 to H.264 MP4', async () => {
    const q = new MediaJobQueue(() => undefined)
    for (const [f, copy] of cases()) {
      const probe = await probeMedia(f)
      expect(MP4_COPYABLE_VIDEO.has(probe.videoCodec ?? '')).toBe(copy)
      const job = await q.start('convert', f, { videoPlayable: copy })
      const done = await q.waitFor(job.id)
      expect(done.state, `${f}: ${done.error}`).toBe('done')
      const out = await probeMedia(done.outputPath)
      expect(out.videoCodec).toBe('h264')
      expect(out.audioCodec).toBe('aac')
      expect(out.width).toBe(320)
      expect(Math.abs(out.duration - probe.duration), f).toBeLessThan(250_000)
      expect(done.outputPath.endsWith('.mp4')).toBe(true)
    }
  }, 180_000)
})
