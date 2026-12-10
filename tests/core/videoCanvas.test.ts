/** Stream 1G (video / canvas): reverse, speed to 100× + duration, and friends. */
import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveAudio, resolveFrame, setClipSpeed, sourceTimeAt, validateProject, type Project, type VideoClip } from '@core/index'
import { separateAudio } from '@core/audio/operations'
import { MAX_CLIP_SPEED, setClipsReverse, speedForDuration } from '@core/speed/speedOps'
import { MAX_AUDIBLE_SPEED } from '@core/composition/resolve'
import { MAX_PLAY_RATE, videoRequests } from '@core/playback/videoSync'
import { S, baseProject, videoTrack } from './fixtures'

function addVideo(p: Project, start: number) {
  return addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start })) as VideoClip
}

describe('reverse (VE-005)', () => {
  it('reverses a video clip and its separated audio together, and back', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    separateAudio(p, v.id)
    const audio = Object.values(p.clips).find((c) => c.type === 'audio')!
    expect(setClipsReverse(p, [v.id], true)).toBe(2)
    expect((p.clips[v.id] as VideoClip).reverse).toBe(true)
    expect((p.clips[audio.id] as VideoClip).reverse).toBe(true)
    // Reversed: the first timeline frame shows the end of the source.
    expect(sourceTimeAt(p.clips[v.id] as VideoClip, 0)).toBe(S(10))
    expect(sourceTimeAt(p.clips[v.id] as VideoClip, S(9))).toBe(S(1))
    expect(validateProject(p)).toEqual([])
    expect(setClipsReverse(p, [v.id], false)).toBe(2)
    expect((p.clips[audio.id] as VideoClip).reverse).toBe(false)
  })

  it('leaves separated audio alone once it no longer lines up with the video', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    separateAudio(p, v.id)
    const audio = Object.values(p.clips).find((c) => c.type === 'audio')!
    audio.start = S(1)
    setClipsReverse(p, [v.id], true)
    expect((p.clips[audio.id] as VideoClip).reverse).toBe(false)
  })

  it('refuses clips that cannot be reversed and locked tracks', () => {
    const p = baseProject()
    expect(() => setClipsReverse(p, [], true)).toThrow(/Select a video or audio/)
    const v = addVideo(p, 0)
    p.tracks.find((t) => t.id === v.trackId)!.locked = true
    expect(() => setClipsReverse(p, [v.id], true)).toThrow(/locked/)
  })
})

describe('speed to 100× and duration (VE-006, KF-014)', () => {
  it('typing a duration sets the matching speed', () => {
    const p = baseProject()
    const v = addVideo(p, 0) // 10 s
    expect(speedForDuration(v, S(2))).toBeCloseTo(5)
    setClipSpeed(p, v.id, speedForDuration(v, S(2)))
    expect(p.clips[v.id].duration).toBe(S(2))
    expect(speedForDuration({ duration: S(10), speed: 1 }, 0)).toBe(1)
    expect(speedForDuration({ duration: S(10), speed: 1 }, Number.NaN)).toBe(1)
    expect(speedForDuration({ duration: S(10), speed: 1 }, 1)).toBe(MAX_CLIP_SPEED)
  })

  it('accepts 50× and 100×: the clip gets that much shorter and still validates', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    setClipSpeed(p, v.id, 50)
    expect(p.clips[v.id].duration).toBe(S(0.2))
    setClipSpeed(p, v.id, 100)
    expect(p.clips[v.id].duration).toBe(S(0.1))
    expect(sourceTimeAt(p.clips[v.id] as VideoClip, S(0.05))).toBe(S(5))
    expect(validateProject(p)).toEqual([])
  })

  it('mutes clips faster than the audible limit and drives their decoder by seeks', () => {
    const p = baseProject()
    const v = addVideo(p, 0)
    setClipSpeed(p, v.id, MAX_AUDIBLE_SPEED)
    expect(resolveAudio(p).length).toBe(1)
    setClipSpeed(p, v.id, 20)
    expect(resolveAudio(p).length).toBe(0)
    const frame = resolveFrame(p, S(0.1))
    const req = videoRequests(p, frame, S(0.1))
    expect(req[0].speed).toBeGreaterThan(MAX_PLAY_RATE)
    expect(req[0].canPlay).toBe(false)
    setClipSpeed(p, v.id, 4)
    expect(videoRequests(p, resolveFrame(p, S(0.1)), S(0.1))[0].canPlay).toBe(true)
  })
})
