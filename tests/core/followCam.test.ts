import { describe, expect, it } from 'vitest'
import { PlayerTracker, boxFromClick, defaultPlayerBox, foregroundMask, medianBackground, type RgbFrame } from '../../src/core/tracking/playerTracker'
import { applyFollowCam, followPath, mergeTrackFrom, planFollowCam, refreshFollowCam, removeFollowCam } from '../../src/core/ai/followCam'
import { createProject, createVideoClip } from '../../src/core/model/factories'
import { addClip } from '../../src/core/timeline/operations'
import { validateProject } from '../../src/core/model/validate'
import { resolveFrame } from '../../src/core/composition/resolve'
import type { MediaAsset, TrackSample } from '../../src/core/model/types'

// ---------------------------------------------------------------------------
// Synthetic tennis court: blue court, white lines, sensor noise, and players
// drawn as a shirt over shorts/legs, 20×44 px on a 320×180 frame.
// ---------------------------------------------------------------------------

const W = 320
const H = 180

type RGB = [number, number, number]
interface Person {
  x: number
  y: number
  shirt: RGB
  shorts: RGB
  /** Leg phase (players change shape as they run). */
  phase: number
}

function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

function court(): Uint8Array {
  const d = new Uint8Array(W * H * 3)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3
      const line = y === 30 || y === 150 || x === 40 || x === 280 || (y > 30 && y < 150 && x === 160)
      const c: RGB = line ? [235, 235, 235] : x < 30 || x > 290 ? [60, 120, 70] : [40, 90, 160]
      d[i] = c[0]
      d[i + 1] = c[1]
      d[i + 2] = c[2]
    }
  return d
}

function rect(d: Uint8Array, x0: number, y0: number, x1: number, y1: number, c: RGB) {
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, Math.round(y1)); y++)
    for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, Math.round(x1)); x++) {
      const i = (y * W + x) * 3
      d[i] = c[0]
      d[i + 1] = c[1]
      d[i + 2] = c[2]
    }
}

function drawPerson(d: Uint8Array, p: Person) {
  const skin: RGB = [220, 170, 130]
  rect(d, p.x - 4, p.y - 22, p.x + 4, p.y - 14, skin) // head
  rect(d, p.x - 9, p.y - 14, p.x + 9, p.y + 2, p.shirt) // shirt
  rect(d, p.x - 8, p.y + 2, p.x + 8, p.y + 10, p.shorts) // shorts
  const swing = Math.round(4 * Math.sin(p.phase))
  rect(d, p.x - 6 + swing, p.y + 10, p.x - 2 + swing, p.y + 22, skin) // legs
  rect(d, p.x + 2 - swing, p.y + 10, p.x + 6 - swing, p.y + 22, skin)
}

function frame(people: Person[], noise: () => number, extra?: (d: Uint8Array) => void): RgbFrame {
  const d = court()
  for (const p of people) drawPerson(d, p)
  extra?.(d)
  for (let i = 0; i < d.length; i++) d[i] = Math.max(0, Math.min(255, d[i] + Math.round((noise() - 0.5) * 12)))
  return { width: W, height: H, data: d }
}

const RED: RGB = [200, 40, 40]
const WHITE: RGB = [240, 240, 240]
const BLACK: RGB = [25, 25, 30]
const YELLOW: RGB = [230, 210, 40]

/**
 * Our player (red shirt, white shorts) runs right along the baseline; a ball
 * kid (red shirt, BLACK shorts) runs left on the same line and passes right
 * in front of them halfway through.
 */
function crossingScene(n = 60) {
  const noise = rng(7)
  const frames: RgbFrame[] = []
  const truth: { x: number; y: number }[] = []
  for (let i = 0; i < n; i++) {
    const a: Person = { x: 80 + i * 2.6, y: 100, shirt: RED, shorts: WHITE, phase: i * 0.7 }
    const b: Person = { x: 240 - i * 2.6, y: 103, shirt: RED, shorts: BLACK, phase: i * 0.9 + 1 }
    frames.push(frame([a, b], noise))
    truth.push({ x: a.x, y: a.y })
  }
  return { frames, truth }
}

describe('player tracker', () => {
  it('builds a background plate without the moving players', () => {
    const { frames } = crossingScene(40)
    const bg = medianBackground(frames.filter((_, i) => i % 3 === 0))!
    const plate = court()
    let off = 0
    for (let i = 0; i < plate.length; i++) off = Math.max(off, Math.abs(bg.data[i] - plate[i]))
    expect(off).toBeLessThan(12) // noise only, no players
    const mask = foregroundMask(frames[10], bg)!
    expect(mask).not.toBeNull()
    // Player A's shirt is foreground; empty court is not.
    expect(mask[100 * W + Math.round(80 + 10 * 2.6)]).toBe(1)
    expect(mask[60 * W + 100]).toBe(0)
    // A frame that no longer matches the plate (camera moved, exposure jumped) can't use it.
    const changed = { ...frames[10], data: frames[10].data.map((v) => Math.min(255, v + 70)) }
    expect(foregroundMask(changed, bg)).toBeNull()
  })

  it('finds the player under a click', () => {
    const { frames } = crossingScene(40)
    const bg = medianBackground(frames.filter((_, i) => i % 3 === 0))
    const r = boxFromClick(frames[0], bg, 81, 98)
    expect(r.found).toBe(true)
    expect(r.box.x).toBeCloseTo(80, -1)
    expect(r.box.y).toBeCloseTo(100, -1)
    expect(r.box.h).toBeGreaterThan(36)
    expect(r.box.h).toBeLessThan(54)
    expect(r.box.w).toBeLessThan(26)
    // Clicking empty court: a person-sized box at the click.
    const miss = boxFromClick(frames[0], bg, 200, 40)
    expect(miss.found).toBe(false)
    expect(miss.box).toEqual(defaultPlayerBox(W, H, 200, 40))
  })

  it('stays on its player when a look-alike crosses in front', () => {
    const { frames, truth } = crossingScene(60)
    const bg = medianBackground(frames.filter((_, i) => i % 3 === 0))
    const pick = boxFromClick(frames[0], bg, truth[0].x, truth[0].y).box
    const tr = new PlayerTracker(frames[0], pick, { background: bg, fps: 30 })
    let worstAfter = 0
    for (let i = 1; i < frames.length; i++) {
      const s = tr.update(frames[i])
      const err = Math.abs(s.x - truth[i].x)
      if (i > 35) worstAfter = Math.max(worstAfter, err)
    }
    // After the crossing (frames ~30) the two are > 25 px apart and diverging.
    expect(worstAfter).toBeLessThan(8)
  })

  it('coasts behind an obstacle and picks the player up again', () => {
    const noise = rng(3)
    const frames: RgbFrame[] = []
    const truth: number[] = []
    // A yellow umpire's chair hides x 150..185 for the middle of the run.
    const chair = (d: Uint8Array) => rect(d, 150, 60, 185, 140, YELLOW)
    for (let i = 0; i < 50; i++) {
      const a: Person = { x: 90 + i * 3, y: 100, shirt: RED, shorts: WHITE, phase: i * 0.7 }
      frames.push(frame([a], noise, chair))
      truth.push(a.x)
    }
    const bg = medianBackground(frames.filter((_, i) => i % 3 === 0))
    const tr = new PlayerTracker(frames[0], boxFromClick(frames[0], bg, 90, 100).box, { background: bg, fps: 30 })
    const steps = frames.slice(1).map((f) => tr.update(f))
    const hidden = steps.filter((s, k) => truth[k + 1] > 162 && truth[k + 1] < 174)
    expect(hidden.some((s) => s.lost)).toBe(true)
    // Out the other side and well clear of the chair: back on the player.
    for (let k = 0; k < steps.length; k++) if (truth[k + 1] > 205) expect(Math.abs(steps[k].x - truth[k + 1])).toBeLessThan(6)
    expect(steps[steps.length - 1].lost).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Camera path
// ---------------------------------------------------------------------------

function media(w = 1920, h = 1080): MediaAsset {
  return { id: 'm1', kind: 'video', path: '/v.mp4', name: 'v.mp4', folderId: null, importedAt: '', fileSize: 1, fileMtimeMs: 1, duration: 20e6, width: w, height: h, hasVideo: true, hasAudio: false, fps: 30 }
}

/** A player sprinting side to side along the baseline, hidden for half a second. */
function rally(): TrackSample[] {
  const out: TrackSample[] = []
  for (let i = 0; i <= 300; i++) {
    const t = i / 30
    const x = 0.5 + 0.3 * Math.sin(t * 1.3)
    const hidden = t > 4 && t < 4.5
    out.push({ t: Math.round(t * 1e6), x: hidden ? 0.9 : x, y: 0.6, w: 0.03, h: 0.12, confidence: hidden ? 0.1 : 0.9 })
  }
  return out
}

describe('follow-cam path', () => {
  it('keeps the player in a 9:16 frame even with the calmest camera', () => {
    const track = rally()
    for (const smoothing of [0, 0.6, 1]) {
      const visW = 1080 / 1920 / (1920 / 1080) // 9:16 window of a 16:9 source
      const path = followPath(track, smoothing, visW, 1)
      for (let i = 0; i < path.length; i++) {
        const tr = track[i]
        if (tr.confidence < 0.35) continue
        expect(Math.abs(path[i].x - tr.x)).toBeLessThan(visW / 2 - tr.w / 2)
      }
      // Hidden stretch: the camera does not jump to the bogus 0.9 positions.
      const atHidden = path.filter((p) => p.t > 4.05 && p.t < 4.45)
      for (const p of atHidden) expect(p.x).toBeLessThan(0.85)
    }
    // Calmer = less camera motion.
    const motion = (s: number) => {
      const p = followPath(track, s, 0.316, 1)
      return p.slice(1).reduce((a, q, i) => a + Math.abs(q.x - p[i].x), 0)
    }
    expect(motion(1)).toBeLessThan(motion(0))
  })

  it('removes one-frame glitches', () => {
    const track = rally()
    track[100] = { ...track[100], x: 0.05, confidence: 0.6 }
    const path = followPath(track, 0, 0.316, 1)
    expect(Math.abs(path[100].x - track[99].x)).toBeLessThan(0.03)
  })

  it('writes Fill + zoom + keyframes that put the player in the middle of the canvas', () => {
    const p = createProject('r', { width: 1080, height: 1920, aspectPreset: '9:16' })
    const m = media()
    p.media[m.id] = m
    const clip = addClip(p, { ...createVideoClip(m, { trackId: p.tracks[0].id, start: 0 }), sourceIn: 0, duration: 10e6 }) as ReturnType<typeof createVideoClip>
    const track = rally()
    p.clips[clip.id] = { ...p.clips[clip.id], tracking: { region: { x: 0.5, y: 0.6, w: 0.03, h: 0.12 }, startTime: 0, samples: track } } as typeof clip
    refreshFollowCam(p, clip.id, { smoothing: 0.3, zoom: 1.5 })
    const c = p.clips[clip.id]
    expect(c.type === 'video' && c.followCam).toEqual({ smoothing: 0.3, zoom: 1.5 })
    expect(c.keyframes['visual.transform.x']?.length).toBeGreaterThan(3)
    // Zoomed in, there is room to move vertically too.
    expect(c.keyframes['visual.transform.y']?.length).toBeGreaterThan(0)
    expect(validateProject(p)).toEqual([])
    for (const tl of [1e6, 3e6, 6e6, 8.5e6]) {
      const s = track[Math.round((tl / 1e6) * 30)]
      const layer = resolveFrame(p, tl).layers[0]
      const px = (layer.box.cx - layer.box.width / 2 + s.x * layer.box.width) / 1080
      expect(px).toBeGreaterThan(0.1)
      expect(px).toBeLessThan(0.9)
      // The layer always covers the canvas.
      expect(layer.box.cx - layer.box.width / 2).toBeLessThanOrEqual(0.5)
      expect(layer.box.cx + layer.box.width / 2).toBeGreaterThanOrEqual(1079.5)
    }
    removeFollowCam(p, clip.id)
    const r = p.clips[clip.id]
    expect(r.keyframes['visual.transform.x']).toBeUndefined()
    expect(r.type === 'video' && r.followCam).toBeNull()
    expect(r.type === 'video' && r.tracking?.samples.length).toBe(track.length)
  })

  it('does nothing sideways on a same-shape canvas without zoom', () => {
    const plan = planFollowCam({ start: 0, duration: 1e6, sourceIn: 0, speed: 1, reverse: false }, rally().slice(0, 30), 1920, 1080, 1920, 1080, { smoothing: 0.5, zoom: 1 })
    expect(plan).toEqual({ x: [], y: [] })
  })

  it('applyFollowCam rejects non-video clips', () => {
    const p = createProject('r')
    expect(() => applyFollowCam(p, 'nope', { x: [], y: [] }, { smoothing: 0.5, zoom: 1 })).toThrow()
  })

  it('re-picking part-way replaces only the rest of the track', () => {
    const old = rally()
    const fresh = old.filter((s) => s.t >= 5e6).map((s) => ({ ...s, x: 0.2 }))
    const merged = mergeTrackFrom(old, fresh, 5e6)
    expect(merged.length).toBe(old.length)
    expect(merged.filter((s) => s.t < 5e6).every((s, i) => s === old[i])).toBe(true)
    expect(merged.filter((s) => s.t >= 5e6).every((s) => s.x === 0.2)).toBe(true)
  })
})
