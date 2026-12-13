import { describe, expect, it } from 'vitest'
import { BallDetector, bigMovers, detectBallCandidates, trackBall, type BallFrame } from '../../src/core/tracking/ballTracker'
import { ballSeenShare, followBallPath, refreshFollowCam } from '../../src/core/ai/followCam'
import { createProject, createVideoClip } from '../../src/core/model/factories'
import { addClip } from '../../src/core/timeline/operations'
import { validateProject } from '../../src/core/model/validate'
import { resolveFrame } from '../../src/core/composition/resolve'
import type { MediaAsset, TrackSample } from '../../src/core/model/types'

// ---------------------------------------------------------------------------
// Synthetic courtside clip at analysis size (480×270, 60 fps): a blue court
// with lines and sensor noise, a running player (a 14×34 px figure whose legs
// change every frame), a 3 px ball flying between the two baselines with
// bounces, and a static bright speck that flickers (a light reflection).
// ---------------------------------------------------------------------------

const W = 480
const H = 270
const FPS = 60

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

/** Ball position at frame i: two shots across the court with a bounce each, then out of play. */
function ballAt(i: number): { x: number; y: number } | null {
  const t = i / FPS
  if (t < 0.5 || t >= 3.5) return null
  // Shot 1 (0.5–2 s): left → right; shot 2 (2–3.5 s): right → left.
  const shot = t < 2 ? 0 : 1
  const u = (t - (shot ? 2 : 0.5)) / 1.5
  const x = shot ? 400 - 320 * u : 80 + 320 * u
  // Ground line drifts with depth; a bounce at u = 0.65.
  const ground = 150 + 20 * Math.sin(u * Math.PI)
  const h = u < 0.65 ? 60 * Math.sin((u / 0.65) * Math.PI) : 30 * Math.sin(((u - 0.65) / 0.35) * Math.PI)
  return { x, y: ground - h }
}

function playerAt(i: number): { x: number; y: number } {
  const t = i / FPS
  return { x: 120 + 25 * t, y: 170 }
}

function frame(i: number, seed = 7): BallFrame {
  const r = rng(seed * 1000 + i)
  const d = new Uint8Array(W * H * 3)
  for (let j = 0; j < H; j++)
    for (let k = 0; k < W; k++) {
      const p = (j * W + k) * 3
      const n = (r() - 0.5) * 8
      let c: [number, number, number] = j < 100 ? [40, 50, 45] : [55, 75, 110] // curtain / court
      if (j >= 100 && (Math.abs(j - 200) < 1 || Math.abs(k - 240) < 1)) c = [220, 220, 220] // lines
      d[p] = Math.max(0, Math.min(255, c[0] + n))
      d[p + 1] = Math.max(0, Math.min(255, c[1] + n))
      d[p + 2] = Math.max(0, Math.min(255, c[2] + n))
    }
  const fill = (x0: number, y0: number, w: number, h: number, c: [number, number, number]) => {
    for (let j = Math.max(0, Math.round(y0)); j < Math.min(H, Math.round(y0 + h)); j++)
      for (let k = Math.max(0, Math.round(x0)); k < Math.min(W, Math.round(x0 + w)); k++) {
        const p = (j * W + k) * 3
        d[p] = c[0]
        d[p + 1] = c[1]
        d[p + 2] = c[2]
      }
  }
  // Player: shirt, shorts, legs that swing.
  const pl = playerAt(i)
  fill(pl.x - 7, pl.y - 34, 14, 14, [235, 235, 235])
  fill(pl.x - 6, pl.y - 20, 12, 8, [20, 20, 25])
  const sw = Math.sin(i * 0.6) * 5
  fill(pl.x - 5 + sw, pl.y - 12, 3, 12, [200, 160, 130])
  fill(pl.x + 2 - sw, pl.y - 12, 3, 12, [200, 160, 130])
  // Flickering speck (static).
  if (i % 3 === 0) fill(60, 120, 2, 2, [250, 250, 250])
  const b = ballAt(i)
  if (b) fill(b.x - 1.5, b.y - 1.5, 3, 3, [215, 225, 200])
  return { width: W, height: H, data: d }
}

function runClip(frames: number) {
  const det = new BallDetector()
  for (let i = 0; i < frames; i++) det.push(frame(i))
  return trackBall(det.flush(), { fps: FPS, width: W, height: H })
}

describe('ball detection', () => {
  it('finds the ball as a candidate', () => {
    const i = 60
    const c = detectBallCandidates(frame(i - 1), frame(i), frame(i + 1))
    const b = ballAt(i)!
    const near = c.filter((q) => Math.hypot(q.x - b.x, q.y - b.y) < 3)
    expect(near.length).toBe(1)
  })

  it('marks the player as a big mover but not the ball', () => {
    const i = 90
    const busy = bigMovers(frame(i - 1), frame(i), frame(i + 1))
    const BW = Math.ceil(W / 8)
    const at = (x: number, y: number) => busy[((y / 8) | 0) * BW + ((x / 8) | 0)]
    const pl = playerAt(i)
    expect(at(pl.x, pl.y - 25)).toBe(1)
    const b = ballAt(i)!
    expect(at(b.x, b.y)).toBe(0)
  })
})

describe('ball tracking', () => {
  const frames = Math.round(4 * FPS)
  const path = runClip(frames)

  it('follows the ball through both shots and the bounces', () => {
    expect(path.length).toBe(frames)
    let seen = 0
    let n = 0
    let err = 0
    for (let i = 0; i < frames; i++) {
      const b = ballAt(i)
      if (!b) continue
      n++
      if (path[i].confidence > 0) {
        seen++
        err = Math.max(err, Math.hypot(path[i].x - b.x, path[i].y - b.y))
      }
    }
    expect(seen / n).toBeGreaterThan(0.9)
    // Within a few pixels wherever it reports the ball (hits/bounces are interpolated).
    expect(err).toBeLessThan(8)
  })

  it('never puts the ball on the running player', () => {
    path.forEach((p, i) => {
      if (p.confidence === 0 || ballAt(i)) return
      const pl = playerAt(i)
      expect(Math.abs(p.x - pl.x) < 12 && p.y > pl.y - 40 && p.y < pl.y + 4).toBe(false)
    })
  })

  it('reports no ball before the serve and after the point', () => {
    const early = path.slice(0, Math.round(0.4 * FPS))
    const late = path.slice(Math.round(3.6 * FPS))
    expect(early.every((p) => p.confidence === 0)).toBe(true)
    expect(late.every((p) => p.confidence === 0)).toBe(true)
  })
})

describe('follow ball camera', () => {
  // Ball track in source fractions at 60 fps, plus a player on the left half.
  const ball: TrackSample[] = []
  const player: TrackSample[] = []
  for (let i = 0; i < 4 * FPS; i++) {
    const b = ballAt(i)
    const t = Math.round((i / FPS) * 1e6)
    ball.push({ t, x: (b?.x ?? 240) / W, y: (b?.y ?? 135) / H, w: 0.006, h: 0.01, confidence: b ? 0.9 : 0 })
    const p = playerAt(i)
    player.push({ t, x: p.x / W, y: (p.y - 17) / H, w: 14 / W, h: 34 / H, confidence: 1 })
  }
  const visW = (1080 * 9) / 16 / 1920

  for (const smoothing of [0, 0.6, 1])
    it(`keeps the ball in a 9:16 frame (smoothness ${smoothing})`, () => {
      for (const pl of [null, player]) {
        const path = followBallPath(ball, pl, smoothing, visW, 1)
        ball.forEach((b, i) => {
          if (b.confidence > 0) expect(Math.abs(path[i].x - b.x)).toBeLessThanOrEqual(visW / 2 + 1e-9)
        })
      }
    })

  it('frames the player while the ball is not in play, and leans towards them during it', () => {
    const both = followBallPath(ball, player, 0.6, visW, 1)
    const only = followBallPath(ball, null, 0.6, visW, 1)
    // Before the serve: the player is in the shot.
    expect(Math.abs(both[10].x - player[10].x)).toBeLessThan(visW / 2)
    // Overall the player is in view more often with them in the plan.
    const inView = (path: { x: number }[]) => player.filter((p, i) => Math.abs(p.x - path[i].x) < visW / 2).length
    expect(inView(both)).toBeGreaterThan(inView(only))
  })

  it('writes follow-ball keyframes through refreshFollowCam (and back to the player)', () => {
    const p = createProject('r', { width: 1080, height: 1920, aspectPreset: '9:16' })
    const m = { id: 'med_ball', kind: 'video', name: 'rally.mp4', path: '/x/rally.mp4', duration: 4e6, width: 1920, height: 1080, fps: 60, hasAudio: false } as unknown as MediaAsset
    p.media[m.id] = m
    const clip = addClip(p, { ...createVideoClip(m, { trackId: p.tracks[0].id, start: 0 }), sourceIn: 0, duration: 4e6 }) as ReturnType<typeof createVideoClip>
    expect(() => refreshFollowCam(p, clip.id, { subject: 'ball' })).toThrow(/no tracked ball/)
    const c0 = p.clips[clip.id]
    if (c0.type !== 'video') throw new Error('video')
    c0.ballTrack = { region: { x: 0.5, y: 0.5, w: 0, h: 0 }, startTime: 0, samples: ball }
    c0.tracking = { region: { x: 0.3, y: 0.6, w: 0.03, h: 0.12 }, startTime: 0, samples: player }
    refreshFollowCam(p, clip.id, { smoothing: 0.5, zoom: 1, subject: 'ball-player' })
    const c = p.clips[clip.id]
    expect(c.type === 'video' && c.followCam).toEqual({ smoothing: 0.5, zoom: 1, subject: 'ball-player' })
    expect(validateProject(p)).toEqual([])
    for (const sec of [1, 1.5, 2.5, 3]) {
      const b = ball[Math.round(sec * FPS)]
      const layer = resolveFrame(p, sec * 1e6).layers[0]
      const px = (layer.box.cx - layer.box.width / 2 + b.x * layer.box.width) / 1080
      expect(px).toBeGreaterThan(0)
      expect(px).toBeLessThan(1)
    }
    // Changing smoothness keeps following the ball.
    refreshFollowCam(p, clip.id, { smoothing: 0.9 })
    const c2 = p.clips[clip.id]
    expect(c2.type === 'video' && c2.followCam?.subject).toBe('ball-player')
    refreshFollowCam(p, clip.id, { subject: 'player' })
    const c3 = p.clips[clip.id]
    expect(c3.type === 'video' && c3.followCam).toEqual({ smoothing: 0.9, zoom: 1 })
    expect(ballSeenShare(ball)).toBeCloseTo(3 / 4, 1)
  })
})
