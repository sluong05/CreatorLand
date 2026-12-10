import { describe, expect, it } from 'vitest'
import { playbackBoundary, MIN_LOOP_US } from '@core/playback/loop'

const S = (s: number) => Math.round(s * 1e6)

/** Simulates the transport clock: `steps` ticks of `dt` from `start`, applying the boundary like Playback.tick. */
function simulate(opts: { duration: number; range: { in: number; out: number } | null; loop: boolean; stopAt?: number | null }, start: number, dt: number, steps: number) {
  let t = start
  let prev = start
  let stopped = false
  for (let i = 0; i < steps && !stopped; i++) {
    const now = t + dt
    const b = playbackBoundary({ duration: opts.duration, range: opts.range, loop: opts.loop, stopAt: opts.stopAt ?? null, prev })
    if (b.restart != null && now >= b.end) t = b.restart
    else if (now >= b.end) {
      t = b.end
      stopped = true
    } else t = now
    prev = t
  }
  return { t, stopped }
}

describe('loop playback (UI-019)', () => {
  it('without loop stops at the end or at the Out point of Play range', () => {
    expect(playbackBoundary({ duration: S(10), range: null, loop: false, stopAt: null, prev: 0 })).toEqual({ end: S(10), restart: null })
    expect(playbackBoundary({ duration: S(10), range: { in: S(2), out: S(4) }, loop: false, stopAt: S(4), prev: S(2) })).toEqual({ end: S(4), restart: null })
    expect(simulate({ duration: S(10), range: null, loop: false }, 0, S(1 / 30), 400)).toEqual({ t: S(10), stopped: true })
  })

  it('with loop on and range 2-4 s, after 5 s of playback the playhead is between 2 and 4 s', () => {
    const r = simulate({ duration: S(10), range: { in: S(2), out: S(4) }, loop: true }, S(2), S(1 / 30), 150)
    expect(r.stopped).toBe(false)
    expect(r.t).toBeGreaterThanOrEqual(S(2))
    expect(r.t).toBeLessThan(S(4))
  })

  it('loops the whole timeline without a range', () => {
    expect(playbackBoundary({ duration: S(10), range: null, loop: true, stopAt: null, prev: S(9) })).toEqual({ end: S(10), restart: 0 })
    const r = simulate({ duration: S(3), range: null, loop: true }, 0, S(0.1), 45) // 4.5 s
    expect(r.stopped).toBe(false)
    expect(r.t).toBeGreaterThanOrEqual(S(1.4))
    expect(r.t).toBeLessThanOrEqual(S(1.6))
  })

  it('started past the Out point, plays to the end and then repeats the range', () => {
    const b = playbackBoundary({ duration: S(10), range: { in: S(2), out: S(4) }, loop: true, stopAt: null, prev: S(6) })
    expect(b).toEqual({ end: S(10), restart: S(2) })
  })

  it('ignores degenerate ranges and empty timelines', () => {
    expect(playbackBoundary({ duration: S(10), range: { in: S(2), out: S(2) + MIN_LOOP_US - 1 }, loop: true, stopAt: null, prev: 0 })).toEqual({ end: S(10), restart: 0 })
    expect(playbackBoundary({ duration: 0, range: null, loop: true, stopAt: null, prev: 0 })).toEqual({ end: 0, restart: null })
    // A range reaching past the end is clipped to the timeline.
    expect(playbackBoundary({ duration: S(5), range: { in: S(2), out: S(8) }, loop: true, stopAt: null, prev: S(3) })).toEqual({ end: S(5), restart: S(2) })
  })
})
