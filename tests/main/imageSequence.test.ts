import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { encodeImageSequence } from '../../src/main/media/imageSequence'
import { probeMedia } from '../../src/main/media/probe'

const dir = mkdtempSync(join(tmpdir(), 'cl-seq-'))
process.env.CREATORLAND_HOME = join(dir, 'home')
const ff = () => binaryPaths().ffmpeg!
const shots = join(dir, 'shots')
const alpha = join(dir, 'alpha')
const pad = (n: number) => String(n).padStart(4, '0')

beforeAll(() => {
  mkdirSync(shots)
  mkdirSync(alpha)
  // 120 frames: frame n is a grey level n*2 (so frame order can be checked), 64×36.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:r=30:d=4', '-vf', "geq=lum='N*2':cb=128:cr=128", '-start_number', '1', join(shots, 'img_%04d.png')])
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red@0.5:s=64x36:r=30:d=0.4,format=rgba', '-start_number', '1', join(alpha, 'a_%04d.png')])
}, 60_000)
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('image sequence import (PH-023)', () => {
  it('encodes img_0001..0120.png into one 4 s clip at 30 fps, in frame order, cached', async () => {
    const paths = Array.from({ length: 120 }, (_, i) => join(shots, `img_${pad(i + 1)}.png`))
    const out = await encodeImageSequence(paths, 30)
    expect(out.endsWith('.mp4')).toBe(true)
    const pr = await probeMedia(out)
    expect(pr.kind).toBe('video')
    expect(Math.abs(pr.duration - 4_000_000)).toBeLessThan(40_000)
    expect(pr.fps).toBe(30)
    expect([pr.width, pr.height]).toEqual([64, 36])
    const raw = execFileSync(ff(), ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 26 })
    const lum = (f: number) => raw[f * 64 * 36 + 18 * 64 + 32]
    const src = (f: number) => execFileSync(ff(), ['-v', 'error', '-i', paths[f], '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])[18 * 64 + 32]
    for (const f of [10, 60, 100]) expect(Math.abs(lum(f) - src(f))).toBeLessThan(4)
    expect(src(100) - src(10)).toBeGreaterThan(100)
    expect(await encodeImageSequence(paths, 30)).toBe(out)
    await expect(encodeImageSequence(paths.slice(0, 5), 30)).rejects.toThrow(/sequence/)
    await expect(encodeImageSequence([...paths.slice(0, 50), ...paths.slice(51)], 30)).rejects.toThrow(/sequence/)
  }, 120_000)
  it('stills with transparency become VP9 WebM with alpha', async () => {
    const paths = Array.from({ length: 12 }, (_, i) => join(alpha, `a_${pad(i + 1)}.png`))
    const out = await encodeImageSequence(paths, 30)
    expect(out.endsWith('.webm')).toBe(true)
    const pr = await probeMedia(out)
    expect(pr.videoCodec).toBe('vp9')
  }, 120_000)
  it('a still with a sibling .MOV is a Live Photo', async () => {
    const still = join(dir, 'IMG_0001.JPG')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36', '-frames:v', '1', still])
    expect((await probeMedia(still)).livePhotoMotion).toBeUndefined()
    const mov = join(dir, 'IMG_0001.MOV')
    execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36:r=30:d=1', '-pix_fmt', 'yuv420p', '-f', 'mov', mov])
    expect((await probeMedia(still)).livePhotoMotion).toBe(mov)
    copyFileSync(still, join(dir, 'other.png'))
    writeFileSync(join(dir, 'other.MOV'), 'x')
    expect((await probeMedia(join(dir, 'other.png'))).livePhotoMotion).toBeUndefined()
  }, 60_000)
})
