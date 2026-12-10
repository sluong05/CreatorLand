import { describe, expect, it } from 'vitest'
import { detectImageSequences, livePhotoCandidates, sequencePattern } from '@core/media/imageSequence'

const frames = (pre: string, from: number, to: number, pad: number, ext = 'png') => Array.from({ length: to - from + 1 }, (_, i) => `/shots/${pre}${String(from + i).padStart(pad, '0')}.${ext}`)

describe('image sequence detection (PH-023)', () => {
  it('finds a padded run of 120 frames and keeps other files apart', () => {
    const paths = [...frames('img_', 1, 120, 4), '/shots/cover.jpg', '/music/song.mp3']
    const { sequences, rest } = detectImageSequences(paths)
    expect(sequences).toHaveLength(1)
    const s = sequences[0]
    expect(s.paths).toHaveLength(120)
    expect([s.start, s.digits, s.name]).toEqual([1, 4, 'img_####.png'])
    expect(sequencePattern(s)).toBe('/shots/img_%04d.png')
    expect(rest).toEqual(['/shots/cover.jpg', '/music/song.mp3'])
  })
  it('unpadded numbers, gaps split runs, short runs and mixed extensions are not sequences', () => {
    const unpadded = frames('f', 1, 15, 0)
    expect(sequencePattern(detectImageSequences(unpadded).sequences[0])).toBe('/shots/f%d.png')
    const gap = [...frames('a', 1, 12, 3), ...frames('a', 20, 24, 3)]
    const r = detectImageSequences(gap)
    expect(r.sequences.map((s) => s.paths.length)).toEqual([12])
    expect(r.rest).toHaveLength(5)
    expect(detectImageSequences(frames('b', 1, 5, 3)).sequences).toHaveLength(0)
    expect(detectImageSequences([...frames('c', 1, 6, 3, 'png'), ...frames('c', 7, 12, 3, 'jpg')]).sequences).toHaveLength(0)
    expect(detectImageSequences(frames('clip', 1, 20, 3, 'mp4')).sequences).toHaveLength(0)
    expect(sequencePattern({ ...detectImageSequences(frames('50%_', 1, 10, 2)).sequences[0] })).toBe('/shots/50%%_%02d.png')
  })
  it('Live Photo movie candidates sit next to the still', () => {
    expect(livePhotoCandidates('/p/IMG_1234.HEIC')).toEqual(['/p/IMG_1234.MOV', '/p/IMG_1234.mov'])
    expect(livePhotoCandidates('/p/IMG_1.jpg')).toEqual(['/p/IMG_1.MOV', '/p/IMG_1.mov'])
    expect(livePhotoCandidates('/p/a.png')).toEqual([])
  })
})
