import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveFrame, validateProject } from '@core/index'
import { placeTakes, planTakes } from '@core/media/takePlacement'
import { mainTrack } from '@core/timeline/rippleInsert'
import { addColorMatte, isFullCanvasMatte } from '@core/media/colorMatte'
import { baseProject, S, videoMedia, videoTrack } from './fixtures'

describe('screen / camera takes (MI-023 / MI-024)', () => {
  it('places a take at the playhead on a new top video track with its audio', () => {
    const p = baseProject()
    addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
    p.media.take = videoMedia('take', 10)
    const [id] = placeTakes(p, [{ media: p.media.take, kind: 'screen' }], S(4))
    const c = p.clips[id]
    expect(c.start).toBe(S(4))
    expect(p.tracks[0].id).toBe(c.trackId)
    expect(p.tracks[0].name).toBe('Screen recording')
    expect(c.type === 'video' && !c.audio.muted).toBe(true)
    expect(validateProject(p)).toEqual([])
    expect(() => placeTakes(p, [{ media: videoMedia('ghost'), kind: 'camera' }], 0)).toThrow()
  })

  it('puts the camera in the corner above the screen and the voice on a voice-over track, grouped', () => {
    for (const [w, h] of [[1920, 1080], [1080, 1920]]) {
      const p = baseProject()
      p.settings.width = w
      p.settings.height = h
      p.media.scr = videoMedia('scr', 10)
      p.media.cam = videoMedia('cam', 10)
      p.media.mic = { ...videoMedia('mic', 10), kind: 'audio', hasVideo: false, hasAudio: true }
      const before = p.tracks.length
      const [scr, cam, mic] = placeTakes(p, [{ media: p.media.mic, kind: 'audio' }, { media: p.media.cam, kind: 'camera' }, { media: p.media.scr, kind: 'screen' }], 0)
      const row = (id: string) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId)
      expect(row(cam)).toBeLessThan(row(scr))
      // Empty project: the screen uses the main track instead of adding one.
      expect(p.clips[scr].trackId).toBe(mainTrack(p)?.id)
      expect(p.tracks.length).toBe(before + 2)
      expect(p.tracks.find((t) => t.id === p.clips[mic].trackId)?.voiceover).toBe(true)
      expect(new Set([scr, cam, mic].map((id) => p.clips[id].groupId)).size).toBe(1)
      expect(p.clips[cam].groupId).toBeTruthy()
      const c = p.clips[cam]
      if (c.type !== 'video') throw new Error('not video')
      const t = c.visual.transform
      const width = Math.min(w, (h * 16) / 9) * t.scaleX
      const height = (width * 9) / 16
      expect(t.x * w + width / 2).toBeCloseTo(w - 0.03 * Math.min(w, h), 3)
      expect(t.y * h + height / 2).toBeCloseTo(h - 0.03 * Math.min(w, h), 3)
      expect(validateProject(p)).toEqual([])
    }
  })

  it('records the voice with the camera, else with the screen, else on its own', () => {
    const plan = (screen: boolean, camera: boolean, mic: boolean, systemAudio: boolean) => planTakes({ screen, camera, mic, systemAudio }).map((t) => `${t.kind}:${t.audio}`)
    expect(plan(true, true, true, false)).toEqual(['screen:null', 'camera:mic'])
    expect(plan(true, true, true, true)).toEqual(['screen:system', 'camera:mic'])
    expect(plan(true, false, true, false)).toEqual(['screen:mic'])
    expect(plan(true, false, true, true)).toEqual(['screen:system', 'audio:mic'])
    expect(plan(false, true, true, true)).toEqual(['camera:mic'])
    expect(plan(false, false, true, true)).toEqual(['audio:mic'])
    expect(plan(false, false, false, true)).toEqual([])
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
