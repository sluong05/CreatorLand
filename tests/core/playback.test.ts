import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveAudio, resolveFrame, setTransition } from '@core/index'
import { gainAt } from '@core/composition/resolve'
import { gainCurve, planAudio, PCM_CHUNK_FRAMES, PCM_SAMPLE_RATE } from '@core/playback/audioPlan'
import { decideVideoSync, SEEK_EPSILON, videoRequests } from '@core/playback/videoSync'
import { canvasToLocal, hitTestLayers, layerCorners, localToCanvas } from '@core/composition/geometry'
import { audioTrack, baseProject, S, videoTrack } from './fixtures'

function projectWithAudio(opts: { speed?: number; reverse?: boolean; sourceIn?: number } = {}) {
  const p = baseProject()
  const c = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: S(1) }), duration: S(4) })
  if (opts.sourceIn) (c as { sourceIn: number }).sourceIn = opts.sourceIn
  if (opts.speed) (c as { speed: number }).speed = opts.speed
  if (opts.reverse) (c as { reverse: boolean }).reverse = true
  return { p, c }
}

describe('planAudio', () => {
  it('tiles a segment exactly with chunk-aligned pieces', () => {
    const { p } = projectWithAudio({ sourceIn: S(2) })
    const pieces = planAudio(resolveAudio(p), 0, S(10))
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces[0].timelineStart).toBeCloseTo(S(1), 3)
    expect(pieces[0].frameStart).toBe(2 * PCM_SAMPLE_RATE)
    for (let i = 1; i < pieces.length; i++) {
      expect(pieces[i].timelineStart).toBeCloseTo(pieces[i - 1].timelineEnd, 6) // no gaps/overlaps
      expect(pieces[i].frameStart % PCM_CHUNK_FRAMES).toBe(0)
    }
    expect(pieces.at(-1)!.timelineEnd).toBeCloseTo(S(5), 3)
    const frames = pieces.reduce((n, x) => n + x.frameEnd - x.frameStart, 0)
    expect(frames).toBe(4 * PCM_SAMPLE_RATE)
  })

  it('returns identical pieces for overlapping windows (so the live scheduler can dedupe)', () => {
    const { p } = projectWithAudio()
    const segs = resolveAudio(p)
    const a = planAudio(segs, S(1.3), S(2.5))
    const b = planAudio(segs, S(2.0), S(3.0))
    const keys = (x: typeof a) => x.map((q) => `${q.frameStart}-${q.frameEnd}`)
    const shared = keys(a).filter((k) => keys(b).includes(k))
    expect(shared.length).toBeGreaterThan(0)
  })

  it('maps speed: 2x covers twice the source in the same timeline span', () => {
    const { p } = projectWithAudio({ speed: 2 })
    const pieces = planAudio(resolveAudio(p), 0, S(100))
    const frames = pieces.reduce((n, x) => n + x.frameEnd - x.frameStart, 0)
    expect(frames).toBe(8 * PCM_SAMPLE_RATE)
    expect(pieces.every((x) => x.speed === 2)).toBe(true)
  })

  it('reverse plays the source span backwards in timeline order', () => {
    const { p } = projectWithAudio({ reverse: true })
    const pieces = planAudio(resolveAudio(p), 0, S(100))
    expect(pieces[0].reverse).toBe(true)
    // First piece in time holds the END of the source span.
    expect(pieces[0].frameEnd).toBe(4 * PCM_SAMPLE_RATE)
    expect(pieces.at(-1)!.frameStart).toBe(0)
  })

  it('drops audio past the end of the decoded file', () => {
    const { p } = projectWithAudio()
    const pieces = planAudio(resolveAudio(p), 0, S(100), { framesFor: () => 2 * PCM_SAMPLE_RATE })
    expect(pieces.at(-1)!.frameEnd).toBe(2 * PCM_SAMPLE_RATE)
    expect(pieces.at(-1)!.timelineEnd).toBeCloseTo(S(3), 3)
  })

  it('gain curve follows clip fades via gainAt', () => {
    const { p, c } = projectWithAudio()
    ;(c as { audio: { fadeIn: number } }).audio.fadeIn = S(1)
    const pieces = planAudio(resolveAudio(p), 0, S(100))
    const curve = gainCurve(pieces[0], pieces[0].timelineStart, gainAt)
    expect(curve[0]).toBeCloseTo(0, 2)
    expect(curve[curve.length - 1]).toBeGreaterThan(curve[0])
  })
})

describe('decideVideoSync', () => {
  const base = { playing: true, desired: 5, current: 5, paused: false, seeking: false, seekTarget: null, speed: 1, canPlay: true, frameDur: 1 / 30 }
  it('keeps rate when in sync', () => {
    expect(decideVideoSync(base)).toEqual({ kind: 'rate', rate: 1 })
  })
  it('nudges rate for small drift, seeks for large drift', () => {
    const ahead = decideVideoSync({ ...base, current: 5.05 })
    expect(ahead.kind).toBe('rate')
    expect((ahead as { rate: number }).rate).toBeLessThan(1)
    const behind = decideVideoSync({ ...base, current: 4.95 })
    expect((behind as { rate: number }).rate).toBeGreaterThan(1)
    expect(decideVideoSync({ ...base, current: 4 })).toEqual({ kind: 'seek', to: 5 + SEEK_EPSILON, pause: false })
  })
  it('starts paused elements and respects speed', () => {
    expect(decideVideoSync({ ...base, paused: true, speed: 2 })).toEqual({ kind: 'play', from: 5 + SEEK_EPSILON, rate: 2 })
  })
  it('seeks exactly when paused, and waits for an in-flight seek to the same frame', () => {
    const p = { ...base, playing: false, paused: true, current: 3 }
    expect(decideVideoSync(p)).toEqual({ kind: 'seek', to: 5 + SEEK_EPSILON, pause: true })
    expect(decideVideoSync({ ...p, seeking: true, seekTarget: 5 + SEEK_EPSILON })).toEqual({ kind: 'none' })
    expect(decideVideoSync({ ...p, current: 5 + SEEK_EPSILON })).toEqual({ kind: 'none' })
  })
  it('reverse clips are seek-driven even while playing', () => {
    expect(decideVideoSync({ ...base, canPlay: false, current: 4.5 }).kind).toBe('seek')
  })
})

describe('videoRequests', () => {
  it('lists visible video layers and pre-rolls upcoming clips', () => {
    const p = baseProject()
    addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(2) })
    const next = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(2) }), duration: S(2), sourceIn: S(5) } as never)
    const frame = resolveFrame(p, S(1.5))
    expect(videoRequests(p, frame, S(1.5)).length).toBe(1)
    const withPre = videoRequests(p, frame, S(1.5), S(1))
    expect(withPre.length).toBe(2)
    const up = withPre.find((r) => r.clipId === next.id)!
    expect(up.upcoming).toBe(true)
    expect(up.sourceTime).toBe(S(5))
  })

  it('pre-rolls a clip before its transition starts and slows decoders through the transition', () => {
    const p = baseProject()
    const a = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(4) })
    const b = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(4) }), duration: S(2), sourceIn: S(5) } as never)
    setTransition(p, a.id, b.id, 'spin', S(1)) // window 3.5 .. 4.5 s
    const early = videoRequests(p, resolveFrame(p, S(3)), S(3), S(1))
    // Both clips have footage beyond the cut (handles): the incoming one starts 0.5 s before its in point, at 1x (TR-014).
    expect(early.find((r) => r.clipId === b.id)).toMatchObject({ upcoming: true, sourceTime: S(4.5) })
    const mid = videoRequests(p, resolveFrame(p, S(4)), S(4))
    expect(mid.map((r) => r.clipId).sort()).toEqual([a.id, b.id].sort())
    for (const r of mid) expect(r.speed).toBeCloseTo(1, 2)
  })

  it('eases decoders through a transition when there is no footage beyond the cut', () => {
    const p = baseProject() // med_v is 10 s long
    const a = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(4), sourceIn: S(6) } as never)
    const b = addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(4) }), duration: S(2), sourceIn: 0 } as never)
    setTransition(p, a.id, b.id, 'spin', S(1))
    const early = videoRequests(p, resolveFrame(p, S(3)), S(3), S(1))
    expect(early.find((r) => r.clipId === b.id)).toMatchObject({ upcoming: true, sourceTime: 0 })
    const mid = videoRequests(p, resolveFrame(p, S(4)), S(4))
    for (const r of mid) expect(r.speed).toBeCloseTo(0.5, 2)
  })
})

describe('layer geometry', () => {
  it('round-trips canvas/local points through rotation and hit-tests top-most first', () => {
    const p = baseProject()
    addClip(p, { ...createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(2) })
    const frame = resolveFrame(p, S(1))
    const box = { ...frame.layers[0].box, rotation: 30 }
    const pt = { x: 100, y: 200 }
    const back = localToCanvas(box, canvasToLocal(box, pt))
    expect(back.x).toBeCloseTo(100, 6)
    expect(back.y).toBeCloseTo(200, 6)
    const cs = layerCorners({ cx: 0, cy: 0, width: 2, height: 2, rotation: 90, flipH: false, flipV: false })
    expect(cs[0].x).toBeCloseTo(1, 6) // TL rotated 90° clockwise lands top-right
    expect(cs[0].y).toBeCloseTo(-1, 6)
    expect(hitTestLayers(frame, { x: 960, y: 540 })?.type).toBe('video')
    expect(hitTestLayers(frame, { x: 5000, y: 540 })).toBeNull()
  })
})
