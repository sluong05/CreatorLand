import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { derivedArgs, firstFrameAtOrAfter, renderDerived } from '../../src/main/media/derivedVideo'
import { MediaJobQueue, checkDerivedSpec, parseFps } from '../../src/main/media/jobs'
import type { MediaJob } from '../../src/shared/ipc'

const dir = mkdtempSync(join(tmpdir(), 'cl-derived-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const W = 160
const H = 48
const ball = join(dir, 'ball.mp4')
const noisy = join(dir, 'noisy.mp4')
const clean = join(dir, 'clean.mp4')
const TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']

/** Gray frames (W×H) of a file. */
function grayFrames(file: string, w = W, h = H): Uint8Array[] {
  const raw = execFileSync(ff(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 })
  const n = raw.length / (w * h)
  return Array.from({ length: n }, (_, f) => new Uint8Array(raw.buffer, raw.byteOffset + f * w * h, w * h))
}

/** Column brightness profile of the middle row band (sum over rows 16..31). */
function profile(f: Uint8Array): number[] {
  const out: number[] = []
  for (let x = 0; x < W; x++) {
    let s = 0
    for (let y = 16; y < 32; y++) s += f[y * W + x]
    out.push(s / 16)
  }
  return out
}

/** Bright runs (> thr) along the profile: [start, end) column spans. */
function runs(p: number[], thr: number): [number, number][] {
  const out: [number, number][] = []
  let s = -1
  p.forEach((v, x) => {
    if (v > thr && s < 0) s = x
    if (v <= thr && s >= 0) {
      out.push([s, x])
      s = -1
    }
  })
  if (s >= 0) out.push([s, p.length])
  return out
}

function stdOfFlat(f: Uint8Array): number {
  let m = 0
  for (const v of f) m += v
  m /= f.length
  let s = 0
  for (const v of f) s += (v - m) ** 2
  return Math.sqrt(s / f.length)
}

function psnr(a: Uint8Array, b: Uint8Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2
  const mse = s / a.length
  return 10 * Math.log10((255 * 255) / Math.max(1e-9, mse))
}

beforeAll(() => {
  // 3 s at 10 fps: a 16 px white square moving 12 px right per frame on black.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=10:d=3[bg];color=c=white:s=16x16:r=10:d=3[b];[bg][b]overlay=x='4+mod(120*t\\,130)':y=16,format=yuv420p`, ...TAGS, '-c:v', 'libx264', '-crf', '4', '-g', '10', ball])
  // Flat mid-gray with strong grain (and the same clip clean).
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=25:d=2`, '-vf', 'noise=alls=10:allf=t,format=yuv420p', ...TAGS, '-c:v', 'libx264', '-crf', '2', noisy])
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=25:d=2`, '-vf', 'format=yuv420p', ...TAGS, '-c:v', 'libx264', '-crf', '2', clean])
}, 60_000)

describe('optical-flow slow motion (VE-008 / KF-017 / AI-029)', () => {
  it('renders real in-between frames: one sharp square at intermediate positions, not two ghosted copies', async () => {
    const out = join(dir, 'flow.mp4')
    const start = await renderDerived(ball, out, { flowFps: 40 }, { startUs: 0, endUs: 1_000_000, frameDurUs: 100_000 })
    expect(start).toBe(0)
    const src = grayFrames(ball)
    const fl = grayFrames(out)
    // 4× the frames over the same 1 s span.
    expect(fl.length).toBeGreaterThanOrEqual(38)
    expect(fl.length).toBeLessThanOrEqual(41)
    const centre = (f: Uint8Array) => {
      const r = runs(profile(f), 128)
      expect(r.length).toBe(1)
      return (r[0][0] + r[0][1]) / 2
    }
    const c0 = centre(src[2])
    const c1 = centre(src[3])
    expect(c1 - c0).toBeCloseTo(12, 0)
    // Interpolated frame halfway between source frames 2 and 3 (file frame 10).
    const mid = fl[10]
    const p = profile(mid)
    const peak = Math.max(...p)
    // One bright square (blending would give two half-bright squares, peak ≈ 128).
    expect(peak).toBeGreaterThan(200)
    const r = runs(p, 128)
    expect(r.length).toBe(1)
    const cm = (r[0][0] + r[0][1]) / 2
    expect(cm).toBeGreaterThan(c0 + 3)
    expect(cm).toBeLessThan(c1 - 3)
    // Ghosting = columns at roughly half brightness. A frame blend of the same instant has the two
    // copies overlapping in only 4 px, with 24 px of half-bright ghost; the interpolated square is solid.
    const half = (q: number[]) => q.filter((v) => v > 60 && v < 190).length
    const solid = (q: number[]) => q.filter((v) => v >= 190).length
    const blend = profile(src[2]).map((v, i) => (v + profile(src[3])[i]) / 2)
    expect(half(blend)).toBeGreaterThanOrEqual(20)
    expect(solid(blend)).toBeLessThanOrEqual(5)
    expect(half(p)).toBeLessThanOrEqual(6)
    expect(solid(p)).toBeGreaterThanOrEqual(12)
  }, 120_000)

  it('starts the file at the source frame on screen at the span start', async () => {
    // Frames are at 0.1 s steps: the span 1.05 s starts in the frame at 1.0 s.
    expect(await firstFrameAtOrAfter(ball, 950_001)).toBe(1_000_000)
    const out = join(dir, 'flow2.mp4')
    const start = await renderDerived(ball, out, { flowFps: 20 }, { startUs: 1_050_000, endUs: 1_600_000, frameDurUs: 100_000 })
    expect(start).toBe(1_000_000)
    const src = grayFrames(ball)
    const fl = grayFrames(out)
    // File frame 0 = source frame 10; file frame 2 = source frame 11.
    expect(psnr(fl[0], src[10])).toBeGreaterThan(30)
    expect(psnr(fl[2], src[11])).toBeGreaterThan(30)
  }, 120_000)
})

describe('video noise reduction (VE-029 / FX-023 / AI-024)', () => {
  it('cuts grain on a flat patch by at least 40% and improves PSNR vs the clean clip by ≥ 3 dB', async () => {
    const ref = grayFrames(clean)[10]
    const before = grayFrames(noisy)[10]
    for (const level of ['low', 'medium', 'high'] as const) {
      const out = join(dir, `dn-${level}.mp4`)
      await renderDerived(noisy, out, { denoise: level }, { startUs: 0, endUs: 2_000_000, frameDurUs: 40_000 })
      const after = grayFrames(out)[10]
      const drop = 1 - stdOfFlat(after) / stdOfFlat(before)
      const gain = psnr(after, ref) - psnr(before, ref)
      if (level !== 'low') {
        expect(drop).toBeGreaterThan(0.4)
        expect(gain).toBeGreaterThan(3)
      } else expect(drop).toBeGreaterThan(0.1)
    }
  }, 180_000)

  it('builds BT.709-tagged x264 args with the denoise filter before interpolation', () => {
    const a = derivedArgs('/in.mp4', '/out.mp4', { denoise: 'medium', flowFps: 120 }, 1.5, 2, 30)
    const vf = a[a.indexOf('-vf') + 1]
    expect(vf.indexOf('hqdn3d')).toBeGreaterThan(0)
    expect(vf.indexOf('hqdn3d')).toBeLessThan(vf.indexOf('minterpolate'))
    expect(vf).toContain('mi_mode=mci')
    expect(vf).toContain('fps=120')
    expect(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 2)).toEqual(['-ss', '1.500000'])
    expect(a).toContain('bt709')
  })
})

describe('deflicker (VE-030 / FX-024 / AI-032)', () => {
  it('evens out frame-to-frame brightness pulses (flicker amplitude down by ≥ 60%), slow changes stay', async () => {
    // 3 s at 25 fps: grey ramp brightening slowly (+20 over 3 s) with a ±18 flicker every other frame.
    const src = join(dir, 'flicker.mp4')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=25:d=3`, '-vf', "geq=lum='100+X/8+20*T/3+18*(2*mod(N\\,2)-1)':cb=128:cr=128,format=yuv420p", ...TAGS, '-c:v', 'libx264', '-crf', '4', src])
    const mean = (f: Uint8Array) => f.reduce((a, v) => a + v, 0) / f.length
    const flicker = (fs: Uint8Array[]) => {
      let s = 0
      for (let i = 1; i < fs.length - 1; i++) s += Math.abs(mean(fs[i]) - (mean(fs[i - 1]) + mean(fs[i + 1])) / 2)
      return s / (fs.length - 2)
    }
    const before = grayFrames(src)
    for (const level of ['low', 'medium', 'high'] as const) {
      const out = join(dir, `df-${level}.mp4`)
      await renderDerived(src, out, { deflicker: level }, { startUs: 0, endUs: 3_000_000, frameDurUs: 40_000 })
      const after = grayFrames(out)
      expect(after.length).toBeGreaterThanOrEqual(before.length - 1)
      expect(flicker(after)).toBeLessThan(flicker(before) * 0.4)
      // The slow brightening survives (mean of the last second above the first).
      const avg = (fs: Uint8Array[]) => fs.reduce((a, f) => a + mean(f), 0) / fs.length
      expect(avg(after.slice(-25)) - avg(after.slice(0, 25))).toBeGreaterThan(8)
    }
    const a = derivedArgs('/in.mp4', '/out.mp4', { deflicker: 'medium', denoise: 'low', flowFps: 60 }, 0, 2, 30)
    const vf = a[a.indexOf('-vf') + 1]
    expect(vf.indexOf('deflicker=size=9')).toBeGreaterThan(0)
    expect(vf.indexOf('deflicker')).toBeLessThan(vf.indexOf('hqdn3d'))
    expect(checkDerivedSpec({ startUs: 0, endUs: 10, deflicker: 'high' })).toEqual({ startUs: 0, endUs: 10, deflicker: 'high' })
    expect(() => checkDerivedSpec({ startUs: 0, endUs: 10, deflicker: 'max' })).toThrow()
  }, 180_000)
})

describe('derived media jobs', () => {
  it('validates requests', () => {
    expect(() => checkDerivedSpec({ startUs: 0, endUs: 10 })).toThrow(/Nothing/)
    expect(() => checkDerivedSpec({ startUs: 5, endUs: 1, denoise: 'low' })).toThrow(/span/)
    expect(() => checkDerivedSpec({ startUs: 0, endUs: 1, denoise: 'max' })).toThrow(/level/)
    expect(() => checkDerivedSpec({ startUs: 0, endUs: 1, flowFps: 1000 })).toThrow(/frame rate/)
    expect(checkDerivedSpec({ startUs: 0.4, endUs: 10, flowFps: 60, extra: 1 })).toEqual({ startUs: 0, endUs: 10, flowFps: 60 })
    expect(parseFps('30000/1001\n0/0')).toBeCloseTo(29.97, 2)
  })

  it('renders through the queue, records the start, reuses the cache, and a cancel leaves no file', async () => {
    const events: MediaJob[] = []
    const q = new MediaJobQueue((j) => events.push(j))
    const job = await q.start('derived', noisy, { derived: { denoise: 'low', startUs: 0, endUs: 1_000_000 } })
    const done = await q.waitFor(job.id)
    expect(done.state).toBe('done')
    expect(done.derived?.fileStartUs).toBe(0)
    expect(existsSync(done.outputPath)).toBe(true)
    expect(existsSync(`${done.outputPath}.json`)).toBe(true)
    // Asking again is answered from the cache.
    const again = await q.start('derived', noisy, { derived: { denoise: 'low', startUs: 0, endUs: 1_000_000 } })
    expect(again.state).toBe('done')
    expect(again.derived?.fileStartUs).toBe(0)
    // Cancel a slow render (optical flow + nlmeans on the whole clip) right after it starts.
    const slow = await q.start('derived', ball, { derived: { denoise: 'high', flowFps: 240, startUs: 0, endUs: 3_000_000 } })
    await new Promise((r) => setTimeout(r, 300))
    q.cancel(slow.id)
    const end = await q.waitFor(slow.id)
    expect(end.state).toBe('cancelled')
    expect(existsSync(end.outputPath)).toBe(false)
    const left = readdirSync(join(dir, 'cache', 'derived')).filter((f) => f.includes('partial'))
    expect(left).toEqual([])
  }, 180_000)
})

describe('derived renders in saved projects', () => {
  it('drops records whose files are gone when a project opens, keeps the rest', async () => {
    const { resolveMedia } = await import('../../src/main/persistence/projectFiles')
    const { createProject } = await import('../../src/core/index')
    const p = createProject('t')
    const kept = join(dir, 'kept.mp4')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=32x32:r=10:d=1', kept])
    p.media.m1 = {
      id: 'm1', kind: 'video', path: ball, name: 'ball.mp4', folderId: null, importedAt: '', fileSize: 1, fileMtimeMs: 0, duration: 3e6, hasVideo: true, hasAudio: false,
      derived: [
        { path: kept, startUs: 0, endUs: 1e6, denoise: 'low' },
        { path: join(dir, 'gone.mp4'), startUs: 0, endUs: 1e6, flowFps: 60 }
      ]
    }
    p.media.m2 = { ...p.media.m1, id: 'm2', derived: [{ path: join(dir, 'gone2.mp4'), startUs: 0, endUs: 1e6, denoise: 'high' }] }
    await resolveMedia(p, dir)
    expect(p.media.m1.derived).toEqual([{ path: kept, startUs: 0, endUs: 1e6, denoise: 'low' }])
    expect(p.media.m2.derived).toBeUndefined()
  })
})
