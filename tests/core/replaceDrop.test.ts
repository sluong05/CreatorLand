import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createClipForMedia, setTransition, type VideoClip } from '@core/index'
import { replaceClipMedia, replaceDropTarget } from '@core/timeline/replaceMedia'
import { S, baseProject, videoMedia, videoTrack } from './fixtures'

describe('drop with ⌥ onto a main-track clip = Replace (TL-047)', () => {
  it('finds the main-track clip under the drop point only', () => {
    const p = baseProject()
    const main = videoTrack(p)
    const a = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: main, start: 0 }) as VideoClip), duration: S(3) })
    const b = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: main, start: S(3) }) as VideoClip), duration: S(2) })
    expect(replaceDropTarget(p, main, S(1))?.id).toBe(a.id)
    expect(replaceDropTarget(p, main, S(3))?.id).toBe(b.id)
    expect(replaceDropTarget(p, main, S(6))).toBeNull() // past the end
    const over = addTrack(p, 'video')
    addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: over.id, start: 0 }) as VideoClip), duration: S(3) })
    expect(replaceDropTarget(p, over.id, S(1))).toBeNull() // overlay tracks keep their normal drop
    expect(replaceDropTarget(p, null, S(1))).toBeNull()
    p.tracks.find((t) => t.id === main)!.locked = true
    expect(replaceDropTarget(p, main, S(1))).toBeNull()
  })

  it('replacing keeps the clip id, place, length and transition', () => {
    const p = baseProject()
    p.media.med_w = videoMedia('med_w', 20)
    const main = videoTrack(p)
    const a = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: main, start: 0 }) as VideoClip), duration: S(3) })
    const b = addClip(p, { ...(createClipForMedia(p.media.med_v, { trackId: main, start: S(3) }) as VideoClip), duration: S(2) })
    setTransition(p, a.id, b.id, 'cross-dissolve', S(0.5))
    const target = replaceDropTarget(p, main, S(4))!
    replaceClipMedia(p, target.id, 'med_w')
    const nb = p.clips[b.id] as VideoClip
    expect(nb.mediaId).toBe('med_w')
    expect([nb.start, nb.duration]).toEqual([S(3), S(2)])
    expect(Object.values(p.transitions)).toHaveLength(1)
  })
})
