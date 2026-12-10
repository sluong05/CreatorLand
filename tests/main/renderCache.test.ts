import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { previewSegmentArgs, storedFramesArgs, storedFramesReadArgs } from '../../src/main/render/args'
import { findRendered, pruneRenderCache, renderCachePath, renderCacheUsage, removeStalePartials, renderCacheTempPath } from '../../src/main/render/store'

const dir = mkdtempSync(join(tmpdir(), 'cl-rendercache-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')

const key = (n: number) => n.toString(16).padStart(32, '0')

describe('render cache store', () => {
  it('finds files by key, refuses bad keys', () => {
    expect(() => renderCachePath('preview', '../x')).toThrow()
    expect(findRendered('preview', 'nope')).toBeNull()
    const p = renderCachePath('preview', key(1))
    writeFileSync(p, Buffer.alloc(10))
    expect(findRendered('preview', key(1))).toBe(p)
    expect(findRendered('export', key(1))).toBeNull()
  })

  it('keeps the folder within its cap, least recently used first, never the files in use', () => {
    for (let i = 10; i < 15; i++) {
      const p = renderCachePath('export', key(i))
      writeFileSync(p, Buffer.alloc(1000))
      const t = new Date(Date.now() - (20 - i) * 60_000)
      utimesSync(p, t, t)
    }
    // Using a file makes it recent.
    findRendered('export', key(10))
    expect(renderCacheUsage('export')).toEqual({ bytes: 5000, files: 5 })
    const keep = new Set([renderCachePath('export', key(11))])
    const freed = pruneRenderCache('export', keep, 2500)
    expect(freed).toBe(3000)
    expect(existsSync(renderCachePath('export', key(10)))).toBe(true)
    expect(existsSync(renderCachePath('export', key(11)))).toBe(true)
    expect(existsSync(renderCachePath('export', key(12)))).toBe(false)
    expect(existsSync(renderCachePath('export', key(14)))).toBe(false)
  })

  it('removes stale partial files', () => {
    const tmp = renderCacheTempPath('preview', key(2))
    writeFileSync(tmp, 'x')
    const old = new Date(Date.now() - 2 * 3600_000)
    utimesSync(tmp, old, old)
    removeStalePartials('preview')
    expect(existsSync(tmp)).toBe(false)
  })
})

describe('preview segment files', () => {
  it('store RGBA frames as frame-exact H.264 (frame i at i / fps, BT.709)', () => {
    const ff = binaryPaths().ffmpeg!
    const ffprobe = binaryPaths().ffprobe!
    const w = 63 // odd sizes are evened
    const h = 35
    const frames = 7
    const raw = Buffer.alloc(w * h * 4 * frames)
    for (let f = 0; f < frames; f++) for (let i = 0; i < w * h; i++) raw.set([f * 30, 128, 255 - f * 30, 255], (f * w * h + i) * 4)
    const out = join(dir, 'seg.mp4')
    const r = spawnSync(ff, previewSegmentArgs(w, h, 29.97, out), { input: raw })
    expect(r.status).toBe(0)
    const probe = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,color_space,nb_frames,codec_name,has_b_frames:frame=pts_time,pkt_pts_time', '-of', 'json', out]).toString())
    const s = probe.streams[0]
    expect([s.codec_name, s.width, s.height, s.color_space, Number(s.nb_frames), s.has_b_frames]).toEqual(['h264', 62, 34, 'bt709', frames, 0])
    // ffprobe < 5.1 (the Mac build's 5.0.1) calls it pkt_pts_time
    const pts = probe.frames.map((f: { pts_time?: string; pkt_pts_time?: string }) => Number(f.pts_time ?? f.pkt_pts_time))
    pts.forEach((t: number, i: number) => expect(Math.abs(t - (i * 1001) / 30000)).toBeLessThan(1e-3))
  })
})

describe('stored export frames (EX-029)', () => {
  it('give back the exact RGBA bytes, alpha included', () => {
    const ff = binaryPaths().ffmpeg!
    const w = 37
    const h = 21
    const frames = 5
    const raw = Buffer.alloc(w * h * 4 * frames)
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24
    const out = join(dir, 'frames.mkv')
    expect(spawnSync(ff, storedFramesArgs(w, h, 30, out), { input: raw }).status).toBe(0)
    const back = spawnSync(ff, storedFramesReadArgs(out), { maxBuffer: 1 << 26 })
    expect(back.status).toBe(0)
    expect(back.stdout.length).toBe(raw.length)
    expect(Buffer.compare(back.stdout, raw)).toBe(0)
  })
})
