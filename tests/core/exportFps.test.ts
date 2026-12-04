import { describe, expect, it } from 'vitest'
import { footageFps, snapFps } from '../../src/shared/export'

describe('snapFps', () => {
  it('snaps variable-frame-rate phone footage to the rate it was recorded at', () => {
    expect(snapFps(59.6)).toBe(59.94)
    expect(snapFps(59.11)).toBe(59.94)
    expect(snapFps(59.96)).toBe(59.94)
    expect(snapFps(60)).toBe(60)
    expect(snapFps(29.8)).toBe(29.97)
    expect(snapFps(30.02)).toBe(30)
    expect(snapFps(23.98)).toBe(23.976)
    expect(snapFps(25)).toBe(25)
  })
  it('keeps unusual rates', () => {
    expect(snapFps(120)).toBe(120)
    expect(snapFps(15)).toBe(15)
    expect(snapFps(0)).toBe(30)
  })
})

describe('footageFps', () => {
  const media = {
    a: { fps: 59.6, hasVideo: true },
    b: { fps: 29.97, hasVideo: true },
    c: { hasVideo: false }
  }
  it('uses the highest rate among video clips on the timeline', () => {
    expect(footageFps({ media, clips: { x: { type: 'video', mediaId: 'b' }, y: { type: 'video', mediaId: 'a' }, z: { type: 'audio', mediaId: 'c' } } })).toBe(59.94)
    expect(footageFps({ media, clips: { x: { type: 'video', mediaId: 'b' }, y: { type: 'video', mediaId: 'a', enabled: false } } })).toBe(29.97)
  })
  it('falls back to imported media, then null', () => {
    expect(footageFps({ media, clips: {} })).toBe(59.94)
    expect(footageFps({ media: { c: { hasVideo: false } }, clips: {} })).toBe(null)
  })
})
