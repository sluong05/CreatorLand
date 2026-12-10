import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { speechLevels } from '../../src/main/media/audioTools'
import { detectScenes, parseSceneScores } from '../../src/main/media/scenes'
import { autoSilenceThreshold, quietSourceSpans } from '../../src/core/audio/silence'
import { sceneCutTimes } from '../../src/core/ai/scenes'

const dir = mkdtempSync(join(tmpdir(), 'cl-smartcut-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
process.env.CREATORLAND_HOME = join(dir, 'home')
const ff = () => binaryPaths().ffmpeg!
const talk = join(dir, 'talk.wav')
const shots = join(dir, 'shots.mp4')

beforeAll(() => {
  // Tone with pauses at 1-2.5 s and 4-5 s.
  execFileSync(ff(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6', '-af', "volume='if(between(t,1,2.5)+between(t,4,5),0,0.5)':eval=frame", talk])
  // Four 1 s shots: red, test pattern, blue, noise.
  execFileSync(ff(), [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=1',
    '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=1',
    '-f', 'lavfi', '-i', 'mandelbrot=s=320x180:r=30',
    '-filter_complex', '[3]trim=duration=1[m];[0][1][2][m]concat=n=4:v=1:a=0,format=yuv420p',
    '-c:v', 'libx264', shots
  ])
}, 60_000)

describe('smart cut analysis (main)', () => {
  it('measures speech-band levels that find the pauses', async () => {
    const lv = await speechLevels(talk)
    expect(lv.length).toBe(300)
    const thr = autoSilenceThreshold(lv)!
    const q = quietSourceSpans(lv, thr)
    expect(q.length).toBe(4)
    expect(Math.abs(q[0] - 1e6)).toBeLessThanOrEqual(40_000)
    expect(Math.abs(q[1] - 2.5e6)).toBeLessThanOrEqual(40_000)
    expect(Math.abs(q[2] - 4e6)).toBeLessThanOrEqual(40_000)
  }, 30_000)

  it('finds the shot changes of concatenated shots (to the frame) and caches the result', async () => {
    const ctl = { cancelled: false }
    const progress: number[] = []
    const scores = await detectScenes(shots, 0, 4e6, (p) => progress.push(p), ctl)
    const cuts = sceneCutTimes(scores, 0.3)
    expect(cuts.length).toBe(3)
    cuts.forEach((t, i) => expect(Math.abs(t - (i + 1) * 1e6)).toBeLessThan(34_000))
    expect(progress[progress.length - 1]).toBe(1)
    // Second run comes from the cache (no progress from FFmpeg).
    const again: number[] = []
    expect(await detectScenes(shots, 0, 4e6, (p) => again.push(p), { cancelled: false })).toEqual(scores)
    expect(again).toEqual([])
  }, 60_000)

  it('reports times relative to the source when the span starts later, and can be cancelled', async () => {
    const scores = await detectScenes(shots, 1.5e6, 2e6, () => undefined, { cancelled: false })
    const cuts = sceneCutTimes(scores, 0.3)
    expect(cuts.length).toBe(2)
    expect(Math.abs(cuts[0] - 2e6)).toBeLessThan(34_000)
    expect(Math.abs(cuts[1] - 3e6)).toBeLessThan(34_000)
    const ctl = { cancelled: true }
    await expect(detectScenes(shots, 0.5e6, 3e6, () => undefined, ctl)).rejects.toThrow('Cancelled')
  }, 60_000)

  it('parses metadata output', () => {
    expect(parseSceneScores('frame:0 pts:0 pts_time:0\nlavfi.scene_score=0.000000\nframe:30 pts:1 pts_time:1\nlavfi.scene_score=0.7\n', 5e5)).toEqual([{ t: 1.5e6, score: 0.7 }])
  })
})
