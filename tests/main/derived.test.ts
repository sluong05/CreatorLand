import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { cacheKey } from '../../src/main/media/cache'
import { MAX_THUMBNAILS, PeakAccumulator, effectiveInterval, peaksFromPcm, poster, thumbnailStrip, waveform } from '../../src/main/media/derived'
import { MediaJobQueue, jobArgs, parseProgressTime } from '../../src/main/media/jobs'
import { checkFile, findInFolder } from '../../src/main/media/relink'
import { probeMedia } from '../../src/main/media/probe'
import { conversionReason } from '../../src/shared/mediaSupport'
import { allowGeneratedRoot, isAllowed } from '../../src/main/media/pathPolicy'
import type { MediaJob } from '../../src/shared/ipc'

const dir = mkdtempSync(join(tmpdir(), 'cl-derived-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const video = join(dir, 'clip.mp4')
const png = join(dir, 'logo.png')
const wav = join(dir, 'tone.wav')
const mpeg2 = join(dir, 'old.mkv')

beforeAll(() => {
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-shortest', '-pix_fmt', 'yuv420p', video])
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red@0.5:size=200x100,format=rgba', '-frames:v', '1', png])
  // 1s silence then 1s full-scale tone: peaks must reflect that.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=1', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=1:sample_rate=44100', '-filter_complex', '[0][1]concat=n=2:v=0:a=1,volume=4', wav])
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-c:v', 'mpeg2video', mpeg2])
}, 60_000)

describe('cache keys', () => {
  it('changes when size or mtime changes', () => {
    expect(cacheKey('/a.mp4', 10, 1000)).toBe(cacheKey('/a.mp4', 10, 1000.2))
    expect(cacheKey('/a.mp4', 10, 1000)).not.toBe(cacheKey('/a.mp4', 11, 1000))
    expect(cacheKey('/a.mp4', 10, 1000)).not.toBe(cacheKey('/a.mp4', 10, 2000))
    expect(cacheKey('/a.mp4', 10, 1000)).not.toBe(cacheKey('/b.mp4', 10, 1000))
  })
})

describe('generated-file allowlist', () => {
  it('allows files under the cache root only', () => {
    allowGeneratedRoot(join(dir, 'cache'))
    expect(isAllowed(join(dir, 'cache', 'thumbs', 'x.jpg'))).toBe(true)
    expect(isAllowed(join(dir, 'cache', '..', 'secret.txt'))).toBe(false)
    expect(isAllowed(join(dir, 'cache-evil', 'x.jpg'))).toBe(false)
    expect(isAllowed('relative/x.jpg')).toBe(false)
  })
})

describe('posters', () => {
  it('makes a small jpg for video and a png (keeps alpha) for images, cached', async () => {
    const v = await poster(video, { height: 90 })
    expect(v.endsWith('.jpg')).toBe(true)
    expect(statSync(v).size).toBeGreaterThan(500)
    const again = await poster(video, { height: 90 })
    expect(again).toBe(v)
    const i = await poster(png, { height: 50 })
    expect(i.endsWith('.png')).toBe(true)
    const probe = await probeMedia(i).catch(() => null)
    expect(probe?.height).toBe(50)
  })
  it('regenerates when the original changes', async () => {
    const copy = join(dir, 'copy.mp4')
    writeFileSync(copy, readFileSync(video))
    const a = await poster(copy)
    utimesSync(copy, new Date(), new Date(Date.now() + 5000))
    const b = await poster(copy)
    expect(a).not.toBe(b)
  })
  it('rejects audio', async () => {
    await expect(poster(wav)).rejects.toThrow()
  })
  it('PH-026: a sideways phone JPG (EXIF orientation 6) probes and posters upright', async () => {
    // 200×100 stored: blue left quarter, red rest. Orientation 6 = show turned 90° clockwise.
    const plain = join(dir, 'plain.jpg')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=200x100,drawbox=x=0:y=0:w=50:h=100:color=blue:t=fill', '-frames:v', '1', plain])
    const d = readFileSync(plain)
    const tiff = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0])
    const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff])
    const seg = Buffer.concat([Buffer.from([0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255]), app1])
    const rot = join(dir, 'phone.jpg')
    writeFileSync(rot, Buffer.concat([d.subarray(0, 2), seg, d.subarray(2)]))
    const pr = await probeMedia(rot)
    expect([pr.width, pr.height, pr.rotation, pr.orientation]).toEqual([200, 100, 90, 6])
    expect((await probeMedia(plain)).rotation).toBeUndefined()
    const out = await poster(rot, { height: 100 })
    const pp = await probeMedia(out)
    expect([pp.width, pp.height]).toEqual([50, 100])
    // Turned clockwise: the blue (stored left) edge is now on top.
    const raw = execFileSync(ff(), ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    const at = (x: number, y: number) => [...raw.subarray((y * 50 + x) * 3, (y * 50 + x) * 3 + 3)]
    expect(at(25, 5)[2]).toBeGreaterThan(150)
    expect(at(25, 95)[0]).toBeGreaterThan(150)
  })
})

describe('thumbnail strips', () => {
  it('caps frame count for long media', () => {
    expect(effectiveInterval(10, 1)).toBe(1)
    expect(effectiveInterval(3600, 1)).toBe(6)
    expect(Math.ceil(7200 / effectiveInterval(7200, 0.5))).toBeLessThanOrEqual(MAX_THUMBNAILS)
  })
  it('extracts one frame per interval with the requested height', async () => {
    const s = await thumbnailStrip(video, { intervalSec: 1, height: 40 })
    expect(s.intervalSec).toBe(1)
    expect(s.files.length).toBeGreaterThanOrEqual(5)
    expect(s.files.length).toBeLessThanOrEqual(7)
    const p = await probeMedia(s.files[0].replace(/\.jpg$/, '.jpg'))
    expect(p.height).toBe(40)
    const cached = await thumbnailStrip(video, { intervalSec: 1, height: 40 })
    expect(cached.files).toEqual(s.files)
  })
  it('uses the keyframe fast path for sparse strips', async () => {
    const s = await thumbnailStrip(video, { intervalSec: 2, height: 40 })
    expect(s.files.length).toBeGreaterThanOrEqual(1)
    for (const f of s.files) expect(statSync(f).size).toBeGreaterThan(100)
  })
  it('returns a single frame for images', async () => {
    const s = await thumbnailStrip(png, { intervalSec: 1, height: 40 })
    expect(s.files).toHaveLength(1)
  })
})

describe('waveforms', () => {
  it('reduces PCM to peaks, across odd chunk boundaries', () => {
    const pcm = Buffer.alloc(8)
    pcm.writeInt16LE(0, 0)
    pcm.writeInt16LE(-16384, 2)
    pcm.writeInt16LE(32767, 4)
    pcm.writeInt16LE(100, 6)
    expect(Array.from(peaksFromPcm(pcm, 2))).toEqual([128, 255])
    const acc = new PeakAccumulator(2)
    acc.push(pcm.subarray(0, 3))
    acc.push(pcm.subarray(3))
    expect(Array.from(acc.finish())).toEqual([128, 255])
  })
  it('produces 100 peaks/s that follow the audio', async () => {
    const w = await waveform(wav)
    expect(w.peaksPerSecond).toBe(100)
    expect(w.peaks.length).toBeGreaterThanOrEqual(199)
    expect(w.peaks.length).toBeLessThanOrEqual(201)
    const first = Math.max(...w.peaks.slice(0, 90))
    const second = Math.max(...w.peaks.slice(110, 190))
    expect(first).toBeLessThan(0.01)
    expect(second).toBeGreaterThan(0.5)
    const again = await waveform(wav)
    expect(again.peaks).toEqual(w.peaks)
  })
  it('works on the audio track of a video', async () => {
    const w = await waveform(video)
    expect(w.peaks.length).toBeGreaterThan(550)
  })
})

describe('format support', () => {
  it('flags codecs Chromium cannot decode', () => {
    const base = { hasVideo: true, hasAudio: true }
    expect(conversionReason({ ...base, path: '/a.mp4', kind: 'video', videoCodec: 'h264', audioCodec: 'aac' })).toBeNull()
    expect(conversionReason({ ...base, path: '/a.mov', kind: 'video', videoCodec: 'prores', audioCodec: 'pcm_s24le' })).toMatch(/PRORES/)
    expect(conversionReason({ ...base, path: '/a.mov', kind: 'video', videoCodec: 'h264', audioCodec: 'pcm_s16be' })).toMatch(/audio/)
    expect(conversionReason({ path: '/a.m4a', kind: 'audio', audioCodec: 'alac', hasVideo: false, hasAudio: true })).toMatch(/ALAC/)
    expect(conversionReason({ path: '/a.HEIC', kind: 'image', hasVideo: true, hasAudio: false })).toMatch(/PNG/)
    expect(conversionReason({ path: '/a.png', kind: 'image', videoCodec: 'png', hasVideo: true, hasAudio: false })).toBeNull()
  })
  it('probe reports a conversion note for MPEG-2 video', async () => {
    const p = await probeMedia(mpeg2)
    expect(p.conversionNote).toMatch(/MPEG2VIDEO/)
  })
})

describe('media jobs', () => {
  it('parses ffmpeg progress', () => {
    expect(parseProgressTime('frame=1\nout_time_us=1500000\nprogress=continue\nout_time_us=2000000\n')).toBe(2_000_000)
    expect(parseProgressTime('nothing')).toBeNull()
  })
  it('builds proxy args that scale to 540p with frequent keyframes', () => {
    const a = jobArgs('proxy', 'video')
    expect(a.join(' ')).toMatch(/min\(540,ih\)/)
    expect(a).toContain('-g')
    expect(jobArgs('convert', 'video', { videoPlayable: true })).toContain('copy')
    expect(jobArgs('convert', 'audio')).toContain('flac')
  })
  it('makes a proxy with progress events, then reuses it', async () => {
    const events: MediaJob[] = []
    const q = new MediaJobQueue((j) => events.push(j))
    const job = await q.start('proxy', video)
    const done = await q.waitFor(job.id)
    expect(done.state).toBe('done')
    const p = await probeMedia(done.outputPath)
    expect(p.videoCodec).toBe('h264')
    expect(p.height).toBe(180) // never upscales
    expect(p.hasAudio).toBe(true)
    expect(events.at(-1)!.progress).toBe(1)
    const again = await q.start('proxy', video)
    expect(again.state).toBe('done')
    expect(again.outputPath).toBe(done.outputPath)
  }, 60_000)
  it('converts MPEG-2 to H.264', async () => {
    const q = new MediaJobQueue(() => undefined)
    const job = await q.start('convert', mpeg2)
    const done = await q.waitFor(job.id)
    expect(done.state).toBe('done')
    expect((await probeMedia(done.outputPath)).videoCodec).toBe('h264')
  }, 60_000)
  it('cancels a running job and leaves no output', async () => {
    const long = join(dir, 'long.mp4')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', long])
    const q = new MediaJobQueue(() => undefined)
    const job = await q.start('proxy', long)
    await new Promise((r) => setTimeout(r, 300))
    expect(q.cancel(job.id)).toBe(true)
    const done = await q.waitFor(job.id)
    expect(done.state).toBe('cancelled')
    expect(await checkFile(done.outputPath)).toBe('missing')
  }, 120_000)
  it('refuses proxies for non-video', async () => {
    const q = new MediaJobQueue(() => undefined)
    await expect(q.start('proxy', wav)).rejects.toThrow()
  })
})

describe('relink', () => {
  it('detects missing and changed files', async () => {
    expect(await checkFile(video, statSync(video).size)).toBe('ok')
    expect(await checkFile(video, 1)).toBe('changed')
    expect(await checkFile(join(dir, 'nope.mp4'))).toBe('missing')
  })
  it('finds moved files by name, preferring a size match', async () => {
    const root = join(dir, 'moved')
    mkdirSync(join(root, 'a', 'b'), { recursive: true })
    mkdirSync(join(root, '.hidden'), { recursive: true })
    writeFileSync(join(root, 'a', 'Clip.mp4'), 'xx')
    writeFileSync(join(root, 'a', 'b', 'clip.mp4'), 'xxxx')
    writeFileSync(join(root, '.hidden', 'logo.png'), 'x')
    const found = await findInFolder(root, [
      { id: 'm1', name: 'clip.mp4', fileSize: 4 },
      { id: 'm2', name: 'logo.png' },
      { id: 'm3', name: 'gone.wav' }
    ])
    expect(found).toEqual([{ id: 'm1', path: join(root, 'a', 'b', 'clip.mp4') }])
  })
})
