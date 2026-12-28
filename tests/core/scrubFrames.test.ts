import { describe, expect, it } from 'vitest'
import { lastAtOrBefore, nextKeyframe, preferScrubFrame, scrubFrameSize } from '../../src/core/playback/scrubFrames'
import { decideVideoSync, MAX_SEEK_WAIT_MS } from '../../src/core/playback/videoSync'

const S = 1_000_000

describe('instant scrubbing: keyframe choice', () => {
  // iPhone-like: a hidden pre-roll keyframe before 0, then one about every 0.93 s.
  const pts = [-568_333, 366_667, 1_301_667, 2_236_667, 3_171_667, 4_105_000]

  it('decodes the keyframe under the playhead first, then outwards', () => {
    const done = new Set<number>()
    const order: number[] = []
    for (;;) {
      const k = nextKeyframe(pts, done, 2.5 * S, 60 * S)
      if (k < 0) break
      order.push(k)
      done.add(k)
    }
    expect(order[0]).toBe(3) // 2.24 s keyframe shows at 2.5 s
    expect(order.slice(1, 3).sort()).toEqual([2, 4])
    expect(order).toHaveLength(pts.length)
  })

  it('stays inside the window around the playhead', () => {
    const k = nextKeyframe(pts, new Set([0, 1, 2]), 0, 1.5 * S)
    expect(k).toBe(-1)
    expect(nextKeyframe(pts, new Set([0, 1]), 0, 1.5 * S)).toBe(2)
  })

  it('finds the copy shown at a time', () => {
    expect(lastAtOrBefore([], 5)).toBe(-1)
    expect(lastAtOrBefore([10, 20, 30], 5)).toBe(0)
    expect(lastAtOrBefore([10, 20, 30], 20)).toBe(1)
    expect(lastAtOrBefore([10, 20, 30], 29)).toBe(1)
    expect(lastAtOrBefore([10, 20, 30], 99)).toBe(2)
  })

  it('shows a copy only when it is closer to the wanted time than the element', () => {
    expect(preferScrubFrame(5 * S, null, 4.8 * S)).toBe(true) // element has nothing
    expect(preferScrubFrame(5 * S, 1 * S, 4.8 * S)).toBe(true) // element still on an old frame
    expect(preferScrubFrame(5 * S, 4.95 * S, 4.8 * S)).toBe(false)
    expect(preferScrubFrame(5 * S, 4.8 * S, 4.8 * S)).toBe(false) // tie: full-quality element
    expect(preferScrubFrame(5 * S, 1 * S, null)).toBe(false)
  })

  it('sizes copies down, never up', () => {
    expect(scrubFrameSize(3840, 2160, 960)).toEqual({ width: 960, height: 540 })
    expect(scrubFrameSize(1080, 1920, 960)).toEqual({ width: 960, height: 1706 })
    expect(scrubFrameSize(640, 360, 960)).toEqual({ width: 640, height: 360 })
  })
})

describe('scrubbing: running seeks are left to land', () => {
  const base = { playing: false, current: 1, paused: true, speed: 1, canPlay: true, frameDur: 1 / 60 }

  it('waits for a running seek instead of replacing it', () => {
    const a = decideVideoSync({ ...base, desired: 3, seeking: true, seekTarget: 2.001, seekAgeMs: 40 })
    expect(a.kind).toBe('none')
  })

  it('seeks to the newest target once nothing is running', () => {
    const a = decideVideoSync({ ...base, current: 2.001, desired: 3, seeking: false, seekTarget: null })
    expect(a).toEqual({ kind: 'seek', to: 3.001, pause: true })
  })

  it('gives up on a seek that takes too long', () => {
    const a = decideVideoSync({ ...base, desired: 3, seeking: true, seekTarget: 2.001, seekAgeMs: MAX_SEEK_WAIT_MS + 1 })
    expect(a.kind).toBe('seek')
  })

  it('callers that do not report the seek age keep re-seeking at once', () => {
    const a = decideVideoSync({ ...base, desired: 3, seeking: true, seekTarget: 2.001 })
    expect(a.kind).toBe('seek')
  })
})
