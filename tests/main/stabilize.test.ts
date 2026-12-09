import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { analyzeStabilization } from '../../src/main/analysis/stabilize'
import { validateStabilizeRequest } from '../../src/main/analysis/ipc'
import { computeCorrection, decodeMotion } from '../../src/core/stabilize/stabilize'
import { estimateReadout } from '../../src/core/stabilize/rollingShutter'

const dir = mkdtempSync(join(tmpdir(), 'cl-stab-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const shaky = join(dir, 'shaky.mp4')
const W = 640
const H = 360
const N = 90
const FPS = 30

function scene(x: number, y: number): number {
  return 128 + 45 * Math.sin(x * 0.09 + Math.sin(y * 0.021) * 3) * Math.cos(y * 0.073) + 35 * Math.sin(x * 0.031 - y * 0.057 + Math.cos(x * 0.013) * 4)
}
// Camera window position (integer px) over a big scene: slow pan right + handheld jitter.
const camX = (i: number) => Math.round(i * 1.5 + 9 * Math.sin(i * 1.3) + 5 * Math.sin(i * 0.7 + 1))
const camY = (i: number) => Math.round(6 * Math.sin(i * 1.1 + 2))

beforeAll(() => {
  const buf = Buffer.alloc(W * H * N)
  for (let i = 0; i < N; i++)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) buf[i * W * H + y * W + x] = Math.max(0, Math.min(255, Math.round(scene(x + camX(i), y + camY(i)))))
  const raw = join(dir, 'frames.gray')
  writeFileSync(raw, buf)
  execFileSync(binaryPaths().ffmpeg!, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', String(FPS), '-i', raw, '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', shaky])
}, 60_000)

describe('stabilization analysis (real FFmpeg decode)', () => {
  it('measures the camera shake of a real file, and caches it', async () => {
    const req = { fromSec: 0, toSec: N / FPS, width: W, height: H, fps: FPS }
    const progress: number[] = []
    const { analysis: a, cached } = await analyzeStabilization(shaky, req, (p) => progress.push(p))
    expect(cached).toBe(false)
    expect(progress.at(-1)).toBe(1)
    expect(a.frames).toBeGreaterThanOrEqual(N - 1)
    expect(a.frames).toBeLessThanOrEqual(N + 1)
    expect(a.width).toBe(320)
    expect(a.height).toBe(180)
    const m = decodeMotion(a.motion, a.frames)
    // Content moves opposite to the camera; analysis frames are half size.
    let err = 0
    for (let i = 1; i < N; i++) {
      err = Math.max(err, Math.abs(m[i * 4] - -(camX(i) - camX(i - 1)) / 2), Math.abs(m[i * 4 + 1] - -(camY(i) - camY(i - 1)) / 2))
    }
    expect(err).toBeLessThan(0.6)
    // Every frame captured at once (no rolling shutter): the shear is measured and the readout reads ~0.
    expect(a.shear).toBeDefined()
    const ro = estimateReadout(a, m)!
    expect(ro.measured).toBe(true)
    expect(ro.ms).toBeLessThan(2)
    // Stabilized camera path (raw + correction) is much smoother than the raw one.
    const c = computeCorrection(a, 'recommended', m)
    let pos = 0
    let rawJerk = 0
    let stabJerk = 0
    const out: number[] = []
    const raw: number[] = []
    for (let i = 0; i < a.frames; i++) {
      if (i) pos += m[i * 4]
      raw.push(pos)
      out.push(pos + c.frames[i * 4])
    }
    for (let i = 1; i < a.frames - 1; i++) {
      rawJerk += Math.abs(raw[i + 1] - 2 * raw[i] + raw[i - 1])
      stabJerk += Math.abs(out[i + 1] - 2 * out[i] + out[i - 1])
    }
    expect(stabJerk).toBeLessThan(rawJerk * 0.3)
    const again = await analyzeStabilization(shaky, req, () => undefined)
    expect(again.cached).toBe(true)
    expect(again.analysis.motion).toBe(a.motion)
  }, 60_000)

  it('validates requests', () => {
    expect(validateStabilizeRequest({ fromSec: 0, toSec: 2, width: 1920, height: 1080, fps: 59.94 })).not.toBeNull()
    expect(validateStabilizeRequest({ fromSec: 2, toSec: 1, width: 1920, height: 1080, fps: 30 })).toBeNull()
    expect(validateStabilizeRequest({ fromSec: 0, toSec: 1, width: 1920, height: 1080 })).toBeNull()
  })
})
