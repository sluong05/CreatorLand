import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { reverseVideo } from '../../src/main/media/reverse'
import { MediaJobQueue } from '../../src/main/media/jobs'
import type { MediaJob } from '../../src/shared/ipc'

const dir = mkdtempSync(join(tmpdir(), 'cl-reverse-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const src = join(dir, 'count.mp4')
const W = 64
const H = 36

/** Red channel of the centre pixel of every frame. */
function reds(file: string): number[] {
  const raw = execFileSync(ff(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 })
  const n = raw.length / (W * H * 3)
  return Array.from({ length: n }, (_, f) => raw[(f * W * H + (H / 2) * W + W / 2) * 3])
}

beforeAll(() => {
  // 5.2 s at 25 fps: red = 2 × frame number (0..258), three chunks of 2 s.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=25:d=5.2,format=rgb24,geq=r='2*N':g=0:b=0`, '-f', 'lavfi', '-i', 'sine=d=5.2', '-shortest', '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv444p', src])
}, 60_000)

describe('reversed preview copy (VE-005)', () => {
  it('holds every source frame once, last first, with no audio', async () => {
    const out = join(dir, 'rev.mp4')
    let last = 0
    await reverseVideo(src, out, { durationUs: 5_200_000, onProgress: (f) => (last = f) })
    const fwd = reds(src)
    const rev = reds(out)
    expect(rev.length).toBe(fwd.length)
    for (let i = 0; i < rev.length; i += 7) expect(Math.abs(rev[i] - fwd[fwd.length - 1 - i])).toBeLessThanOrEqual(3)
    expect(Math.abs(rev[0] - fwd[fwd.length - 1])).toBeLessThanOrEqual(3)
    expect(Math.abs(rev[rev.length - 1] - fwd[0])).toBeLessThanOrEqual(3)
    expect(last).toBeGreaterThan(0.9)
    const streams = execFileSync(binaryPaths().ffprobe!, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out]).toString().trim()
    expect(streams).toBe('video')
    // Working files are cleaned up.
    expect(readdirSync(dir).filter((f) => f.startsWith('work-'))).toEqual([])
  }, 120_000)

  it('runs as a cached media job', async () => {
    const seen: MediaJob[] = []
    const q = new MediaJobQueue((j) => seen.push(j))
    const job = await q.start('reverse', src)
    expect(job.outputPath).toContain(join('cache', 'reversed'))
    const done = await q.waitFor(job.id)
    expect(done.state).toBe('done')
    expect(existsSync(done.outputPath) && statSync(done.outputPath).size > 0).toBe(true)
    // Second request is served from the cache.
    const again = await q.start('reverse', src)
    expect(again.state).toBe('done')
    await expect(q.start('reverse', join(dir, 'nope.wav'))).rejects.toThrow()
  }, 120_000)
})
