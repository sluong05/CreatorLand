import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, presetCurve, resolveAudio, setSpeedCurve, type AudioClip } from '@core/index'
import { planAudio, PCM_SAMPLE_RATE, segmentSourceUs } from '@core/playback/audioPlan'
import { pieceFetchRange, renderPiece } from '@core/playback/pieceRender'
import { audioTrack, baseProject, S } from './fixtures'

const SR = PCM_SAMPLE_RATE

/** 30 s of a 440 Hz sine "decoded" for med_a. */
const sine = new Float32Array(SR * 30).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / SR))

function render(p: ReturnType<typeof baseProject>) {
  const pieces = planAudio(resolveAudio(p), 0, S(60))
  return pieces.map((piece) => {
    const [a, b] = pieceFetchRange(piece)
    const ch = new Float32Array(b - a)
    ch.set(sine.subarray(a, Math.min(b, sine.length)))
    const r = renderPiece(piece, { channels: [ch], firstFrame: a }, SR)
    return { piece, ...r }
  })
}

/** Frequency HEARD: zero-crossing rate of the buffer × playback rate. */
function heardFreq(buf: Float32Array, rate: number): number {
  const a = Math.floor(buf.length * 0.1)
  const b = Math.floor(buf.length * 0.9)
  let n = 0
  for (let i = a + 1; i < b; i++) if (buf[i - 1] < 0 && buf[i] >= 0) n++
  return (n / ((b - a) / SR)) * rate
}

function setup(mut: (c: AudioClip) => void) {
  const p = baseProject()
  const c = addClip(p, { ...createClipForMedia(p.media.med_a, { trackId: audioTrack(p), start: 0 }), duration: S(6) }) as AudioClip
  mut(c)
  return { p, c }
}

describe('speed and pitch in the audio mix', () => {
  it('2x with kept pitch: stretched pieces play at rate 1, 440 Hz heard, buffers fill the timeline span', () => {
    const { p } = setup((c) => {
      c.speed = 2
      c.duration = S(3)
    })
    const out = render(p)
    for (const r of out) {
      expect(r.piece.stretch).toBe(true)
      expect(r.playbackRate).toBe(1)
      const span = (r.piece.timelineEnd - r.piece.timelineStart) / 1e6
      expect(r.channels[0].length / SR / r.playbackRate).toBeCloseTo(span, 3)
      if (r.channels[0].length > SR / 2) expect(Math.abs(heardFreq(r.channels[0], r.playbackRate) - 440)).toBeLessThan(8)
    }
  })
  it('2x without kept pitch plays at rate 2 (pitch doubles), no stretch', () => {
    const { p } = setup((c) => {
      c.speed = 2
      c.duration = S(3)
      c.audio.preservePitch = false
    })
    for (const r of render(p)) {
      expect(r.piece.stretch).toBe(false)
      expect(r.playbackRate).toBe(2)
    }
  })
  it('+12 semitones at 1x doubles the heard pitch and keeps duration', () => {
    const { p } = setup((c) => {
      c.audio.pitchSemitones = 12
    })
    for (const r of render(p)) {
      expect(r.playbackRate).toBeCloseTo(2, 6)
      const span = (r.piece.timelineEnd - r.piece.timelineStart) / 1e6
      expect(r.channels[0].length / SR / r.playbackRate).toBeCloseTo(span, 3)
      if (r.channels[0].length > SR / 2) expect(Math.abs(heardFreq(r.channels[0], r.playbackRate) - 880)).toBeLessThan(15)
    }
  })
  it('speed curve with kept pitch keeps 440 Hz everywhere and tiles the timeline', () => {
    const { p, c } = setup(() => {})
    setSpeedCurve(p, c.id, presetCurve('ramp-down').points)
    const out = render(p)
    let prevEnd = 0
    for (const r of out) {
      expect(r.piece.timelineStart).toBeCloseTo(prevEnd, 0)
      prevEnd = r.piece.timelineEnd
      if (r.channels[0].length > SR / 2) expect(Math.abs(heardFreq(r.channels[0], r.playbackRate) - 440)).toBeLessThan(10)
    }
    expect(prevEnd).toBeCloseTo(p.clips[c.id].duration, -2)
  })
  it('speed curve without kept pitch: steps whose rate follows the curve', () => {
    const { p, c } = setup((cl) => {
      cl.audio.preservePitch = false
    })
    setSpeedCurve(p, c.id, presetCurve('ramp-up').points) // 0.5 → 3
    const out = render(p)
    expect(out.length).toBeGreaterThan(20)
    expect(out[0].playbackRate).toBeLessThan(0.6)
    expect(out.at(-1)!.playbackRate).toBeGreaterThan(2.8)
    // Each step's source range matches the curve mapping at its timeline edges.
    const seg = resolveAudio(p)[0]
    for (const r of out.slice(0, 5)) expect(r.piece.frameStart).toBeCloseTo((segmentSourceUs(seg, r.piece.timelineStart) * SR) / 1e6, -1)
  })
})
