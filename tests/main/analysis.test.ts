import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { binaryPaths } from '../../src/main/services/ffmpeg'
import { analyzeBeats, syncByAudio } from '../../src/main/analysis/audioAnalysis'
import { TrackingJob } from '../../src/main/analysis/tracking'
import { validateTrackingRequest } from '../../src/main/analysis/ipc'

const dir = mkdtempSync(join(tmpdir(), 'cl-analysis-'))
process.env.CREATORLAND_CACHE = join(dir, 'cache')
const ff = () => binaryPaths().ffmpeg!
const moving = join(dir, 'ball.mp4')
const clicks = join(dir, 'clicks.wav')
const camA = join(dir, 'camA.wav')
const camB = join(dir, 'camB.m4a')

function writeWav(path: string, x: Float32Array, sr: number) {
  const b = Buffer.alloc(44 + x.length * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + x.length * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24)
  b.writeUInt32LE(sr * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(x.length * 2, 40)
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2)
  writeFileSync(path, b)
}

// Ball path in a 640x360 frame, t in seconds.
const ballX = (t: number) => 60 + 120 * t
const ballY = (t: number) => 180 + 80 * Math.sin(2 * t)

beforeAll(() => {
  // A 28 px black/white "ball" moving over a noisy textured background.
  execFileSync(ff(), [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'color=c=black:size=28x28:rate=30:duration=4,drawbox=x=7:y=7:w=14:h=14:color=white:t=fill',
    '-filter_complex', `[0]noise=alls=12:allf=t[bg];[bg][1]overlay=x='60+120*t-14':y='180+80*sin(2*t)-14':eval=frame`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-g', '30',
    // One encoder thread so the clip is byte-identical on every machine (x264 output depends on the thread count).
    '-threads', '1', moving
  ])
  // 100 BPM click track, 16 s.
  const sr = 44100
  const x = new Float32Array(sr * 16)
  for (let i = 0; i < x.length; i++) x[i] = 0.02 * (Math.random() - 0.5)
  for (let t = 0.3; t < 16; t += 0.6) {
    const s = Math.round(t * sr)
    for (let i = 0; i < 3000 && s + i < x.length; i++) x[s + i] += 0.8 * Math.exp(-i / 400) * Math.sin((2 * Math.PI * 1000 * i) / sr)
  }
  writeWav(clicks, x, sr)
  // A scene with random bursts; camera A hears it from 1.0 s, camera B from 3.5 s (AAC, quieter).
  const scene = new Float32Array(48000 * 30)
  let seed = 9
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) - 0.5
  for (let i = 0; i < scene.length; i++) scene[i] = 0.01 * rnd()
  for (let k = 0; k < 50; k++) {
    const s = Math.floor((rnd() + 0.5) * (scene.length - 6000))
    for (let i = 0; i < 5000; i++) scene[s + i] += 0.6 * rnd() * Math.exp(-i / 1500)
  }
  const sceneWav = join(dir, 'scene.wav')
  writeWav(sceneWav, scene, 48000)
  execFileSync(ff(), ['-v', 'error', '-y', '-ss', '1.0', '-t', '20', '-i', sceneWav, camA])
  execFileSync(ff(), ['-v', 'error', '-y', '-ss', '3.5', '-t', '20', '-i', sceneWav, '-af', 'volume=0.4', '-c:a', 'aac', camB])
}, 120_000)

describe('motion tracking job (real FFmpeg decode)', () => {
  it('tracks the ball forward and backward from a mid-clip pick', async () => {
    const pick = 2.0
    const job = new TrackingJob(moving, {
      fromSec: 0,
      toSec: 4,
      pickSec: pick,
      region: { x: ballX(pick) / 640, y: ballY(pick) / 360, w: 40 / 640, h: 40 / 360 },
      width: 640,
      height: 360,
      fps: 30
    })
    let progressCalls = 0
    const samples = await job.run(() => progressCalls++)
    expect(progressCalls).toBeGreaterThan(0)
    expect(samples.length).toBeGreaterThan(110)
    expect(samples[0].t).toBeLessThan(50_000)
    let maxErr = 0
    for (const s of samples) {
      const t = s.t / 1e6
      maxErr = Math.max(maxErr, Math.hypot(s.x * 640 - ballX(t), s.y * 360 - ballY(t)))
    }
    // Within ~4 px of the true path at 640 px (tracker runs at 480 px).
    expect(maxErr).toBeLessThan(4.5)
    for (let i = 1; i < samples.length; i++) expect(samples[i].t).toBeGreaterThan(samples[i - 1].t)
  }, 60_000)
  it('validates requests', () => {
    expect(validateTrackingRequest({ fromSec: 0, toSec: 1, pickSec: 2, region: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, width: 10, height: 10, fps: 30 })).toBeNull()
    expect(validateTrackingRequest({ fromSec: 0, toSec: 1, pickSec: 0.5, region: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, width: 10, height: 10, fps: 30 })).not.toBeNull()
    expect(validateTrackingRequest('x')).toBeNull()
  })
})

describe('audio analysis (real FFmpeg decode)', () => {
  it('detects 100 BPM and beat times of a click track', async () => {
    const r = await analyzeBeats(clicks)
    expect(Math.abs(r.bpm - 100)).toBeLessThan(1.5)
    let hits = 0
    for (let t = 0.3; t < 16; t += 0.6) if (r.beats.some((b) => Math.abs(b / 1e6 - t) < 0.03)) hits++
    expect(hits).toBeGreaterThan(22)
    // Cached second call returns the same result.
    expect(await analyzeBeats(clicks)).toEqual(r)
  }, 60_000)
  it('syncs two recordings of the same scene by audio', async () => {
    const [a, b] = await syncByAudio([camA, camB])
    expect(a.offsetSec).toBe(0)
    // Same moment: A time = B time + 2.5 s
    expect(b.offsetSec).toBeCloseTo(2.5, 1)
    expect(Math.abs(b.offsetSec - 2.5)).toBeLessThan(0.03)
    expect(b.confidence).toBeGreaterThan(1.3)
  }, 60_000)
})
