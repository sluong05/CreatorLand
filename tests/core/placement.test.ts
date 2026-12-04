import { describe, expect, it } from 'vitest'
import { addClip, addTrack } from '@core/timeline/operations'
import { placeMediaSequence, visibleVideoTrackFor } from '@core/timeline/placement'
import { createClipForMedia } from '@core/model/factories'
import type { Project } from '@core/model/types'
import { S, audioMedia, baseProject, imageMedia, videoMedia, videoTrack } from './fixtures'

const v = videoMedia('med_v', 4)
const img = imageMedia('med_i')
const a = audioMedia('med_a', 3)
const trackOf = (p: Project, id: string) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId)

describe('placeMediaSequence (files dropped on the editor)', () => {
  it('puts a video on the main track at the given time', () => {
    const p = baseProject()
    const [id] = placeMediaSequence(p, [v], S(1))
    expect(p.clips[id].start).toBe(S(1))
    expect(p.clips[id].trackId).toBe(videoTrack(p))
  })

  it('places several files back to back on one track', () => {
    const p = baseProject()
    const ids = placeMediaSequence(p, [v, img, v], 0)
    const clips = ids.map((id) => p.clips[id])
    expect(clips[1].start).toBe(clips[0].start + clips[0].duration)
    expect(clips[2].start).toBe(clips[1].start + clips[1].duration)
    expect(new Set(clips.map((c) => c.trackId)).size).toBe(1)
  })

  it('adds a new top track when the main track is busy, so the photo is visible', () => {
    const p = baseProject()
    placeMediaSequence(p, [v], 0)
    const before = p.tracks.length
    const [id] = placeMediaSequence(p, [img], S(2))
    expect(p.tracks.length).toBe(before + 1)
    expect(trackOf(p, id)).toBe(0)
  })

  it('never hides a new photo under a busy video track above it', () => {
    const p = baseProject()
    const top = addTrack(p, 'video', 0)
    addClip(p, { ...createClipForMedia(v, { trackId: top.id, start: 0 }) })
    // The main (lower) track is free at 1s, but the top one is not.
    expect(visibleVideoTrackFor(p, S(1), S(1))).toBeNull()
    const [id] = placeMediaSequence(p, [img], S(1))
    expect(trackOf(p, id)).toBe(0)
    expect(p.tracks[0].id).not.toBe(top.id)
  })

  it('uses the lowest free video track when everything above is free', () => {
    const p = baseProject()
    addTrack(p, 'video', 0)
    const [id] = placeMediaSequence(p, [v], 0)
    const videoTracks = p.tracks.filter((t) => t.kind === 'video')
    expect(videoTracks.length).toBe(2)
    expect(p.clips[id].trackId).toBe(videoTracks[1].id)
  })

  it('sends audio-only files to an audio track', () => {
    const p = baseProject()
    const [id] = placeMediaSequence(p, [a], 0)
    expect(p.tracks[trackOf(p, id)].kind).toBe('audio')
  })

  it('honours the drop row, falling back when it does not fit', () => {
    const p = baseProject()
    const audioId = p.tracks.find((t) => t.kind === 'audio')!.id
    const [vid] = placeMediaSequence(p, [v], 0, { preferTrackId: audioId })
    expect(p.tracks[trackOf(p, vid)].kind).toBe('video')
    const [aid] = placeMediaSequence(p, [a], S(10), { preferTrackId: audioId })
    expect(p.clips[aid].trackId).toBe(audioId)
  })

  it('creates a new track when dropped above the first row', () => {
    const p = baseProject()
    const before = p.tracks.length
    const ids = placeMediaSequence(p, [v, img], 0, { newTrack: 'above' })
    expect(p.tracks.length).toBe(before + 1)
    expect(ids.every((id) => trackOf(p, id) === 0)).toBe(true)
  })
})
