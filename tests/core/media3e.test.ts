import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveFrame, validateProject } from '@core/index'
import { placeTake } from '@core/media/takePlacement'
import { addColorMatte, isFullCanvasMatte } from '@core/media/colorMatte'
import { baseProject, S, videoMedia, videoTrack } from './fixtures'

describe('screen / camera takes (MI-023 / MI-024)', () => {
  it('places a take at the playhead on a new top video track with its audio', () => {
    const p = baseProject()
    addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    p.media.take = videoMedia('take', 10)
    const id = placeTake(p, p.media.take, S(4), 'screen')
    const c = p.clips[id]
    expect(c.start).toBe(S(4))
    expect(p.tracks[0].id).toBe(c.trackId)
    expect(p.tracks[0].name).toBe('Screen recording')
    expect(c.type === 'video' && !c.audio.muted).toBe(true)
    expect(validateProject(p)).toEqual([])
    expect(() => placeTake(p, videoMedia('ghost'), 0, 'camera')).toThrow()
  })
})

describe('colour mattes (MI-028)', () => {
  it('covers the full canvas at any aspect ratio, below the footage', () => {
    const p = baseProject()
    addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    const id = addColorMatte(p, S(2), '#FF0000')
    const c = p.clips[id]
    expect(c.type).toBe('shape')
    expect(isFullCanvasMatte(c as never)).toBe(true)
    const vi = p.tracks.findIndex((t) => t.id === videoTrack(p))
    expect(p.tracks.findIndex((t) => t.id === c.trackId)).toBeGreaterThan(vi) // under the footage
    expect(validateProject(p)).toEqual([])
    for (const [w, h] of [[1920, 1080], [1080, 1920], [1080, 1080]]) {
      p.settings.width = w
      p.settings.height = h
      const layer = resolveFrame(p, S(3)).layers.find((l) => l.clipId === id)!
      expect(layer.box.width).toBeCloseTo(w, 0)
      expect(layer.box.height).toBeCloseTo(h, 0)
      expect(layer.box.cx).toBeCloseTo(w / 2, 0)
    }
    expect(() => addColorMatte(p, 0, 'red')).toThrow()
    // A second matte at the same time finds room (another free track or a new one).
    const id2 = addColorMatte(p, S(2), '#00ff00')
    expect(p.clips[id2].trackId).not.toBe(c.trackId)
    expect(validateProject(p)).toEqual([])
  })
})
