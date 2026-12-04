import { describe, expect, it } from 'vitest'
import { cleanSegmentText, cuesForClip, insertCaptionTrack, segmentsToCues, splitText } from '../../src/core/ai/captions'
import { applyReframe, centerFor, fillLayerSize, planReframe, simplify, smoothPath } from '../../src/core/ai/reframe'
import { createProject, createVideoClip } from '../../src/core/model/factories'
import { addClip } from '../../src/core/timeline/operations'
import { validateProject } from '../../src/core/model/validate'
import { resolveFrame } from '../../src/core/composition/resolve'
import type { MediaAsset } from '../../src/core/model/types'

describe('caption text', () => {
  it('drops non-speech annotations and Whisper markers', () => {
    expect(cleanSegmentText(' [Music] ')).toBe('')
    expect(cleanSegmentText('[BLANK_AUDIO]')).toBe('')
    expect(cleanSegmentText(' Hello  (laughs) world ')).toBe('Hello world')
    expect(cleanSegmentText('(applause)', true)).toBe('(applause)')
  })

  it('splits long text at word boundaries, preferring punctuation', () => {
    const pieces = splitText('This is a long sentence that will need splitting, because captions should be short and easy to read.', 42)
    expect(pieces.every((p) => p.length <= 42)).toBe(true)
    expect(pieces.join(' ')).toBe('This is a long sentence that will need splitting, because captions should be short and easy to read.')
    expect(pieces).toHaveLength(3)
    expect(splitText('Short one. And then a second clause follows here.', 42, 2)).toEqual(['Short one. And then a second', 'clause follows here.'])
    expect(splitText('Supercalifragilisticexpialidocious-and-more-and-more-and-more', 10)).toHaveLength(1)
  })

  it('turns segments into timed cues sharing time by length', () => {
    const cues = segmentsToCues(
      [
        { text: ' Hi.', start: 0, end: 1 },
        { text: ' [Music]', start: 1, end: 3 },
        { text: ' This line is long enough that it has to be broken into two captions.', start: 3, end: 9 },
        { text: ' Last words', start: 9.5, end: null }
      ],
      12
    )
    expect(cues[0]).toEqual({ start: 0, end: 1, text: 'Hi.' })
    expect(cues.length).toBe(4)
    expect(cues[1].start).toBe(3)
    expect(cues[2].end).toBeCloseTo(9, 5)
    expect(cues[1].end).toBeCloseTo(cues[2].start, 5)
    expect(cues[3]).toMatchObject({ start: 9.5, end: 12, text: 'Last words' })
  })

  it('gives a very short cue a minimum duration without overlapping', () => {
    const cues = segmentsToCues([{ text: 'A', start: 1, end: 1.05 }, { text: 'B', start: 1.2, end: 2 }], 3)
    expect(cues[0].end).toBeCloseTo(1.2, 5)
    expect(cues[1].start).toBeCloseTo(1.2, 5)
  })

  it('maps cues onto the timeline through the clip start and speed', () => {
    const clip = { start: 10e6, duration: 4e6, speed: 2, reverse: false }
    const cues = cuesForClip([{ start: 1, end: 3, text: 'a' }, { start: 7, end: 9, text: 'b' }, { start: 9, end: 12, text: 'gone' }], clip)
    expect(cues).toEqual([
      { start: 10.5e6, end: 11.5e6, text: 'a' },
      { start: 13.5e6, end: 14e6, text: 'b' }
    ])
    const rev = cuesForClip([{ start: 0, end: 1, text: 'first said' }], { start: 0, duration: 4e6, speed: 1, reverse: true })
    expect(rev).toEqual([{ start: 3e6, end: 4e6, text: 'first said' }])
  })
})

describe('caption track', () => {
  it('adds one editable text clip per cue on a new top track, fixing overlaps', () => {
    const p = createProject()
    const r = insertCaptionTrack(p, [
      { start: 0, end: 2e6, text: 'One' },
      { start: 1.5e6, end: 3e6, text: 'Two' },
      { start: 5e6, end: 6e6, text: '  ' }
    ])
    expect(p.tracks[0].id).toBe(r.trackId)
    expect(p.tracks[0].kind).toBe('text')
    expect(p.tracks[0].subtitles).toBe(true)
    expect(p.tracks[0].name).toBe('Captions')
    const clips = r.clipIds.map((id) => p.clips[id])
    expect(clips.map((c) => (c.type === 'text' ? c.text.content : ''))).toEqual(['One', 'Two'])
    expect(clips[0].start + clips[0].duration).toBe(1.5e6)
    expect(validateProject(p)).toEqual([])
    expect(() => insertCaptionTrack(createProject(), [])).toThrow(/No speech/)
  })
})

function media(w = 1920, h = 1080): MediaAsset {
  return { id: 'm1', kind: 'video', path: '/v.mp4', name: 'v.mp4', folderId: null, importedAt: '', fileSize: 1, fileMtimeMs: 1, duration: 10e6, width: w, height: h, hasVideo: true, hasAudio: false }
}

describe('auto reframe', () => {
  it('computes the fill layer size and the clamped centre', () => {
    const { lw, lh } = fillLayerSize(1920, 1080, 1080, 1920)
    expect(lw).toBeCloseTo((1920 * (1920 / 1080)) / 1080, 5)
    expect(lh).toBeCloseTo(1, 5)
    expect(centerFor(0.5, lw)).toBeCloseTo(0.5)
    // Subject at the far right: the layer slides left as far as it can.
    expect(centerFor(1, lw)).toBeCloseTo(1 - lw / 2)
    expect(centerFor(0.75, 2)).toBeCloseTo(0)
    expect(centerFor(0.3, 1)).toBe(0.5)
  })

  it('smooths, fills gaps and simplifies', () => {
    const path = smoothPath(
      [
        { t: 0, x: 0.2, y: 0.5, weight: 1 },
        { t: 0.5, x: 0.9, y: 0.5, weight: 0 },
        { t: 1, x: 0.2, y: 0.5, weight: 1 }
      ],
      0.5
    )
    expect(path[1].x).toBeCloseTo(0.2, 5) // gap held, not jumping to 0.9
    const pts = Array.from({ length: 50 }, (_, i) => ({ t: i, v: i < 25 ? 0 : 1 }))
    const s = simplify(pts, 0.01)
    expect(s.length).toBeLessThan(6)
    expect(s[0]).toEqual({ t: 0, v: 0 })
    expect(s[s.length - 1]).toEqual({ t: 49, v: 1 })
  })

  it('keeps a moving subject centred on a vertical canvas, in preview/export math', () => {
    const p = createProject('r', { width: 1080, height: 1920, aspectPreset: '9:16' })
    const m = media()
    p.media[m.id] = m
    const clip = addClip(p, { ...createVideoClip(m, { trackId: p.tracks[0].id, start: 2e6 }), sourceIn: 1e6, duration: 8e6 }) as ReturnType<typeof createVideoClip>
    // Subject walks from 35% to 65% of the frame over source 1..9 s.
    const samples = Array.from({ length: 33 }, (_, i) => ({ t: 1 + i * 0.25, x: 0.35 + (0.3 * i) / 32, y: 0.5, weight: 1 }))
    const plan = planReframe(clip, samples, 1920, 1080, 1080, 1920, { smoothing: 0 })
    expect(plan.y).toEqual([])
    expect(plan.x.length).toBeGreaterThanOrEqual(2)
    expect(plan.x.length).toBeLessThan(12)
    applyReframe(p, clip.id, plan)
    expect(validateProject(p)).toEqual([])
    for (const tl of [3e6, 6e6, 9.5e6]) {
      const srcT = (tl - 2e6 + 1e6) / 1e6
      const subject = 0.35 + (0.3 * (srcT - 1)) / 8
      const layer = resolveFrame(p, tl).layers[0]
      // Where the subject lands on the canvas: layer left edge + subject fraction of its width.
      const onCanvas = (layer.box.cx - layer.box.width / 2 + subject * layer.box.width) / 1080
      expect(onCanvas).toBeCloseTo(0.5, 1)
      // The layer always covers the canvas.
      expect(layer.box.cx - layer.box.width / 2).toBeLessThanOrEqual(0.5)
      expect(layer.box.cx + layer.box.width / 2).toBeGreaterThanOrEqual(1079.5)
    }
  })

  it('does nothing on an axis with no room (same aspect)', () => {
    const plan = planReframe({ start: 0, duration: 1e6, sourceIn: 0, speed: 1, reverse: false }, [{ t: 0, x: 0.9, y: 0.9, weight: 1 }], 1920, 1080, 1920, 1080)
    expect(plan).toEqual({ x: [], y: [] })
  })
})
