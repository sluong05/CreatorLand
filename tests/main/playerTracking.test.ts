import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { PlayerTrackingJob } from '../../src/main/analysis/playerTracking'
import { validateTrackingRequest } from '../../src/main/analysis/ipc'

const dir = mkdtempSync(join(tmpdir(), 'cl-player-'))
const court = join(dir, 'court.mp4')
// Same scene as tests/e2e/followcam.e2e.cjs: A (white shorts) runs right from x=100, B (black shorts) left from x=540.
const player = (shorts: string) =>
  `color=c=0xc83030:s=20x44:r=30:d=4,drawbox=x=0:y=0:w=20:h=8:color=0xdcaa82:t=fill,drawbox=x=0:y=24:w=20:h=8:color=${shorts}:t=fill,drawbox=x=0:y=32:w=20:h=12:color=0xdcaa82:t=fill`

beforeAll(() => {
  execFileSync(binaryPaths().ffmpeg!, [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=0x285aa0:s=640x360:r=30:d=4,drawbox=x=80:y=60:w=480:h=240:color=white:t=2',
    '-f', 'lavfi', '-i', player('0xf0f0f0'),
    '-f', 'lavfi', '-i', player('0x18181c'),
    '-filter_complex', "[0][1]overlay=x='100+100*t-10':y='180-22':eval=frame[a];[a][2]overlay=x='540-100*t-10':y='186-22':eval=frame,noise=alls=6:allf=t",
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '14', '-g', '30', '-threads', '1', court
  ])
}, 60_000)

describe('player tracking job (real FFmpeg decode)', () => {
  it('validates player requests (a bare click is allowed only in player mode)', () => {
    const base = { fromSec: 0, toSec: 4, pickSec: 1, width: 640, height: 360, fps: 30, region: { x: 0.5, y: 0.5, w: 0, h: 0 } }
    expect(validateTrackingRequest(base)).toBeNull()
    expect(validateTrackingRequest({ ...base, mode: 'player', forwardOnly: true })).toMatchObject({ mode: 'player', forwardOnly: true })
  })

  it('finds the clicked player mid-clip and follows them both ways through a crossing', async () => {
    const pick = 1.0 // A at x=200, B at x=440
    const job = new PlayerTrackingJob(court, { fromSec: 0, toSec: 4, pickSec: pick, region: { x: 201 / 640, y: 178 / 360, w: 0, h: 0 }, width: 640, height: 360, fps: 30, mode: 'player' })
    let sawRegion = false
    const res = await job.run((p) => (sawRegion ||= !!p.region))
    expect(sawRegion).toBe(true)
    expect(Math.abs(res.region.x * 640 - 200)).toBeLessThan(6)
    expect(res.samples.length).toBeGreaterThan(110)
    let worst = 0
    for (const s of res.samples) {
      const t = s.t / 1e6
      worst = Math.max(worst, Math.abs(s.x * 640 - (100 + 100 * t)))
    }
    expect(worst).toBeLessThan(10)
    // forwardOnly: only from the pick on.
    const fwd = new PlayerTrackingJob(court, { fromSec: 0, toSec: 4, pickSec: 3, region: { x: 400 / 640, y: 178 / 360, w: 0, h: 0 }, width: 640, height: 360, fps: 30, mode: 'player', forwardOnly: true })
    const r2 = await fwd.run(() => {})
    expect(r2.samples[0].t).toBeGreaterThanOrEqual(2.99e6)
    expect(Math.abs(r2.samples[r2.samples.length - 1].x * 640 - (100 + 100 * (r2.samples[r2.samples.length - 1].t / 1e6)))).toBeLessThan(10)
  }, 60_000)
})
