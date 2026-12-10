/** AI-001 / AI-007: captions on speed-ramped clips land where the ramp plays the words. */
import { describe, expect, it } from 'vitest'
import { addClip, createVideoClip } from '@core/index'
import { cuesForClip } from '@core/ai/captions'
import { sourceTimeAt } from '@core/composition/resolve'
import { setSpeedCurve } from '@core/speed/speedOps'
import type { VideoClip } from '@core/model/types'
import { S, baseProject, videoTrack } from './fixtures'

function rampClip(reverse = false) {
  const p = baseProject()
  const c = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: S(2) }), sourceIn: S(1), duration: S(6) }) as VideoClip
  // Slow then fast: a linear mapping would put late words far too early.
  setSpeedCurve(p, c.id, [
    { u: 0, speed: 0.3 },
    { u: 0.5, speed: 0.3 },
    { u: 0.6, speed: 3 },
    { u: 1, speed: 3 }
  ])
  const clip = p.clips[c.id] as VideoClip
  if (reverse) clip.reverse = true
  return { p, clip }
}

describe('captions through speed curves (AI-001)', () => {
  it('each cue / word starts where the clip plays that source time', () => {
    const { p, clip } = rampClip()
    const span = clip.duration * clip.speed
    const words = [0.1, 0.25, 0.5, 0.8].map((f, i) => ({ text: `w${i}`, start: (span * f) / 1e6, end: (span * f) / 1e6 + 0.1 }))
    const cues = cuesForClip([{ start: words[0].start, end: words[3].end, text: 'w0 w1 w2 w3', words }], clip)
    expect(cues).toHaveLength(1)
    for (let i = 0; i < words.length; i++) {
      const t = cues[0].words![i].start
      expect(Math.abs(sourceTimeAt(clip, t, p.media.med_v) - (clip.sourceIn + words[i].start * 1e6))).toBeLessThan(20_000)
    }
    // The linear mapping (old behaviour) would be ~0.4 s off for the late words.
    const linear = clip.start + (words[3].start * 1e6) / clip.speed
    expect(Math.abs(cues[0].words![3].start - linear)).toBeGreaterThan(300_000)
  })

  it('reversed ramped clips too, words kept in time order', () => {
    const { p, clip } = rampClip(true)
    const span = clip.duration * clip.speed
    const words = [0.2, 0.7].map((f, i) => ({ text: `w${i}`, start: (span * f) / 1e6, end: (span * f) / 1e6 + 0.05 }))
    const cues = cuesForClip([{ start: words[0].start, end: words[1].end, text: 'w0 w1', words }], clip)
    const ws = cues[0].words!
    expect(ws.map((w) => w.text)).toEqual(['w1', 'w0'])
    expect(Math.abs(sourceTimeAt(clip, ws[1].end, p.media.med_v) - (clip.sourceIn + words[0].start * 1e6))).toBeLessThan(20_000)
  })

  it('constant speed is unchanged (x2)', () => {
    const p = baseProject()
    const c = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: S(1) }), duration: S(3), speed: 2 }) as VideoClip
    const cues = cuesForClip([{ start: 1, end: 2, text: 'a' }], c)
    expect([cues[0].start, cues[0].end]).toEqual([S(1.5), S(2)])
  })
})
