import { describe, expect, it } from 'vitest'
import {
  addClip,
  addTrack,
  attachToTrack,
  createClipForMedia,
  createEditorStore,
  createTextClip,
  detachFromTrack,
  evaluateProperty,
  RegionTracker,
  resolveFrame,
  setClipTracking,
  simplifyTrack,
  validateProject,
  type GrayFrame,
  type Project,
  type TextClip,
  type TrackingData,
  type VideoClip
} from '@core/index'
import { S, baseProject, videoTrack } from './fixtures'

/** Textured background with a distinctive blob at (cx, cy). */
function makeFrame(w: number, h: number, cx: number, cy: number, r: number, seed = 0): GrayFrame {
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      // Smooth-ish background texture plus slight per-frame noise.
      const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
      let v = 90 + 30 * Math.sin(x * 0.11 + Math.cos(y * 0.05) * 3) * Math.cos(y * 0.07) + 25 * (n - Math.floor(n)) + ((seed * 31 + x) % 5)
      const dx = x - cx
      const dy = y - cy
      if (dx * dx + dy * dy < r * r) v = 220 - 60 * ((Math.abs(dx) + Math.abs(dy)) / (2 * r)) + (dx > 0 ? 20 : 0)
      d[y * w + x] = Math.max(0, Math.min(255, Math.round(v)))
    }
  return { width: w, height: h, data: d }
}

/** Textured background with an asymmetric bar + notch at (cx, cy), turned by `deg` (clockwise). */
function makeRotFrame(w: number, h: number, cx: number, cy: number, deg: number, seed = 0): GrayFrame {
  const d = new Uint8Array(w * h)
  const r = (deg * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
      let v = 70 + 15 * Math.sin(x * 0.09) * Math.cos(y * 0.06) + 15 * (n - Math.floor(n)) + ((seed * 31 + x) % 3)
      // Object coords: inverse-rotate the offset.
      const u = (x - cx) * c + (y - cy) * s
      const q = -(x - cx) * s + (y - cy) * c
      if (Math.abs(u) < 22 && Math.abs(q) < 7) v = u > 10 ? 250 : 200
      if (u > -6 && u < 4 && q > 6 && q < 14) v = 160
      d[y * w + x] = Math.max(0, Math.min(255, Math.round(v)))
    }
  return { width: w, height: h, data: d }
}

describe('region tracker', () => {
  it('KF-020: estimates the rotation of a turning target within 3°', () => {
    const W = 240
    const H = 160
    const at = (i: number) => ({ x: 80 + i * 2, y: 80, a: i * 4 })
    const tr = new RegionTracker(makeRotFrame(W, H, 80, 80, 0), { x: 80, y: 80, w: 48, h: 32 })
    let maxErr = 0
    let last = 0
    for (let i = 1; i <= 45; i++) {
      const p = at(i)
      const r = tr.update(makeRotFrame(W, H, p.x, p.y, p.a, i))
      maxErr = Math.max(maxErr, Math.abs(r.angle - p.a))
      expect(Math.hypot(r.x - p.x, r.y - p.y)).toBeLessThan(3)
      last = r.angle
    }
    expect(maxErr).toBeLessThan(3)
    expect(last).toBeGreaterThan(170)
  })
  it('KF-020: a round target does not drift in angle', () => {
    const tr = new RegionTracker(makeFrame(200, 120, 50, 60, 9), { x: 50, y: 60, w: 24, h: 24 })
    let r = tr.update(makeFrame(200, 120, 53, 60, 9, 1))
    for (let i = 2; i < 30; i++) r = tr.update(makeFrame(200, 120, 50 + 3 * i, 60, 9, i))
    expect(Math.abs(r.angle)).toBeLessThan(3)
  })
  it('follows a fast object on a curved path within 1.5 px', () => {
    const W = 320
    const H = 180
    const path = (i: number) => ({ x: 40 + i * 6, y: 90 + 50 * Math.sin(i * 0.15) })
    const p0 = path(0)
    const tr = new RegionTracker(makeFrame(W, H, p0.x, p0.y, 9), { x: p0.x, y: p0.y, w: 24, h: 24 })
    let maxErr = 0
    for (let i = 1; i < 40; i++) {
      const p = path(i)
      const r = tr.update(makeFrame(W, H, p.x, p.y, 9, i))
      maxErr = Math.max(maxErr, Math.hypot(r.x - p.x, r.y - p.y))
      expect(r.confidence).toBeGreaterThan(0.6)
    }
    expect(maxErr).toBeLessThan(1.5)
  })
  it('reports low confidence when the target disappears', () => {
    const W = 200
    const H = 120
    const tr = new RegionTracker(makeFrame(W, H, 60, 60, 10), { x: 60, y: 60, w: 26, h: 26 })
    const empty = makeFrame(W, H, -100, -100, 10, 3)
    expect(tr.update(empty).confidence).toBeLessThan(0.6)
  })
})

function trackedProject(): { p: Project; video: VideoClip; text: TextClip } {
  const p = baseProject()
  const video = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 })) as VideoClip
  const textTrack = addTrack(p, 'text', 0).id
  const text = addClip(p, createTextClip({ trackId: textTrack, start: S(1) }, { content: 'Ball' }, S(4))) as TextClip
  // Tracked point moves linearly across the source frame from x=0.1 to x=0.9 over 10 s.
  const samples = Array.from({ length: 301 }, (_, i) => ({ t: Math.round((i / 300) * S(10)), x: 0.1 + 0.8 * (i / 300), y: 0.5, w: 0.05, h: 0.05, confidence: 1 }))
  const data: TrackingData = { region: { x: 0.1, y: 0.5, w: 0.05, h: 0.05 }, startTime: 0, samples }
  setClipTracking(p, video.id, data)
  return { p, video: p.clips[video.id] as VideoClip, text: p.clips[text.id] as TextClip }
}

describe('attaching clips to a track', () => {
  it('KF-020: follow rotation turns the follower and its offset with the target; detach restores', () => {
    const { p, video, text } = trackedProject()
    // The target turns 90° clockwise over 10 s (9°/s) and stays at the frame centre.
    const samples = Array.from({ length: 301 }, (_, i) => ({ t: Math.round((i / 300) * S(10)), x: 0.5, y: 0.5, w: 0.05, h: 0.05, confidence: 1, rot: 90 * (i / 300) }))
    setClipTracking(p, video.id, { region: { x: 0.5, y: 0.5, w: 0.05, h: 0.05 }, startTime: 0, samples })
    text.visual.transform.x = 0.5 + 200 / 1920
    text.visual.transform.y = 0.5
    text.visual.transform.rotation = 10
    attachToTrack(p, text.id, video.id, { at: S(1), followRotation: true })
    const f = p.clips[text.id]
    expect(f.trackingLink?.followRotation).toBe(true)
    expect(validateProject(p)).toEqual([])
    const kr = f.keyframes['visual.transform.rotation']
    expect(kr.length).toBeLessThanOrEqual(4)
    const at = (t: number) => resolveFrame(p, t).layers.find((l) => l.clipId === text.id)!
    expect(at(S(1)).box.rotation).toBeCloseTo(10, 1)
    // 3 s later: +27°; the 200 px offset turned by 27° about the centre.
    const L = at(S(4))
    expect(Math.abs(L.box.rotation - 37)).toBeLessThan(0.5)
    const a = (27 * Math.PI) / 180
    expect(Math.abs(L.box.cx - (960 + 200 * Math.cos(a)))).toBeLessThan(2)
    expect(Math.abs(L.box.cy - (540 + 200 * Math.sin(a)))).toBeLessThan(2)
    // A mirrored tracked clip turns the other way.
    video.visual.transform.flipH = true
    setClipTracking(p, video.id, { ...video.tracking! })
    expect(at(S(4)).box.rotation).toBeLessThan(0)
    detachFromTrack(p, text.id)
    expect(p.clips[text.id].keyframes['visual.transform.rotation']).toBeUndefined()
    expect((p.clips[text.id] as TextClip).visual.transform.rotation).toBe(10)
  })
  it('KF-020: without follow rotation, the follower keeps its own rotation keys', () => {
    const { p, video, text } = trackedProject()
    text.keyframes['visual.transform.rotation'] = [{ id: 'k1', time: 0, value: 5, easing: 'linear' }]
    attachToTrack(p, text.id, video.id, { at: S(1) })
    expect(p.clips[text.id].keyframes['visual.transform.rotation']).toHaveLength(1)
  })
  it('follower moves with the tracked point and keeps its offset; keyframes are simplified', () => {
    const { p, video, text } = trackedProject()
    text.visual.transform.x = 0.3
    text.visual.transform.y = 0.2
    attachToTrack(p, text.id, video.id, { at: S(1) })
    expect(validateProject(p)).toEqual([])
    const kx = p.clips[text.id].keyframes['visual.transform.x']
    // Linear motion collapses to very few keyframes.
    expect(kx.length).toBeLessThanOrEqual(4)
    const at = (t: number) => resolveFrame(p, t).layers.find((l) => l.clipId === text.id)!
    // At attach time the text is where it was.
    expect(at(S(1)).box.cx / 1920).toBeCloseTo(0.3, 3)
    // 2 s later the tracked point moved 0.8 * 2/10 = 0.16 of the frame (fit 16:9 media in 16:9 canvas).
    expect(at(S(3)).box.cx / 1920).toBeCloseTo(0.46, 2)
    expect(at(S(3)).box.cy / 1080).toBeCloseTo(0.2, 3)
  })
  it('accounts for the tracked clip transform (scale, flip, position)', () => {
    const { p, video, text } = trackedProject()
    video.visual.transform.scaleX = 0.5
    video.visual.transform.scaleY = 0.5
    video.visual.transform.x = 0.25
    video.visual.transform.flipH = true
    attachToTrack(p, text.id, video.id, { at: S(1) })
    const x1 = resolveFrame(p, S(1)).layers.find((l) => l.clipId === text.id)!.box.cx
    const x3 = resolveFrame(p, S(3)).layers.find((l) => l.clipId === text.id)!.box.cx
    // Half size and flipped: moves LEFT by 0.16 * 0.5 of the canvas.
    expect((x3 - x1) / 1920).toBeCloseTo(-0.08, 2)
  })
  it('regenerates when the tracked clip is edited through the store, and detach restores static position', () => {
    const { p, video, text } = trackedProject()
    const store = createEditorStore(p)
    store.getState().apply('attach', (d) => attachToTrack(d, text.id, video.id, { at: S(1) }))
    const before = store.getState().project.clips[text.id].keyframes['visual.transform.x']
    store.getState().apply('scale', (d) => {
      const v = d.clips[video.id] as VideoClip
      v.visual.transform.scaleX = 0.5
      v.visual.transform.scaleY = 0.5
    })
    const after = store.getState().project.clips[text.id].keyframes['visual.transform.x']
    expect(after).not.toBe(before)
    store.getState().apply('detach', (d) => detachFromTrack(d, text.id))
    const t = store.getState().project.clips[text.id] as TextClip
    expect(t.trackingLink).toBeNull()
    expect(t.keyframes['visual.transform.x']).toBeUndefined()
    expect(evaluateProperty(t, 'visual.transform.x', 0)).toBeCloseTo(t.visual.transform.x, 6)
  })
  it('follow size scales the follower with the tracked region', () => {
    const { p, video, text } = trackedProject()
    const s = video.tracking!.samples
    video.tracking = { ...video.tracking!, samples: s.map((q, i) => ({ ...q, w: 0.05 * (1 + i / 300), h: 0.05 * (1 + i / 300) })) }
    attachToTrack(p, text.id, video.id, { at: S(1), followScale: true })
    const f = p.clips[text.id]
    const a = evaluateProperty(f, 'visual.transform.scaleX', 0)!
    const b = evaluateProperty(f, 'visual.transform.scaleX', S(3))!
    expect(b / a).toBeCloseTo(1.4 / 1.1, 2) // local 0 = timeline 1 s, local 3 s = timeline 4 s
  })
  it('simplifyTrack keeps corners', () => {
    const pts = [
      { t: 0, x: 0, y: 0 },
      { t: 1, x: 0.5, y: 0 },
      { t: 2, x: 1, y: 0 },
      { t: 3, x: 1, y: 0.5 },
      { t: 4, x: 1, y: 1 }
    ]
    expect(simplifyTrack(pts, 0.01).map((q) => q.t)).toEqual([0, 2, 4])
  })
})
