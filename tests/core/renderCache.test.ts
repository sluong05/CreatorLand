import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import { addClip, addTrack, createTextClip, createVideoClip, type Project } from '@core/index'
import { resolveFrame } from '@core/composition/resolve'
import { createEffect } from '@core/effects/catalog'
import { projectDuration } from '@core/model/queries'
import {
  cacheFrameAt,
  cacheFrameTime,
  cacheSegments,
  frameCost,
  HEAVY_COST,
  isCacheKey,
  previewCacheScale,
  sameDeps,
  segmentDeps,
  segmentFrameCount,
  segmentIndexAt,
  segmentKeyInput,
  segmentsInRange,
  sha256Hex,
  stateRuns,
  totalCacheFrames,
  type KeyContext
} from '@core/render/renderCache'
import { S, baseProject, videoTrack } from './fixtures'

/** Video 0-4 s, video 4-8 s (with two effects), a title 1-3 s above. */
function setup(): { p: Project; a: string; b: string; title: string } {
  const p = baseProject()
  const vt = videoTrack(p)
  const a = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: 0 }), duration: S(4) }).id
  const b = addClip(p, { ...createVideoClip(p.media.med_v, { trackId: vt, start: S(4) }), sourceIn: S(1), duration: S(4) }).id
  const tt = addTrack(p, 'text', 0).id
  const title = addClip(p, { ...createTextClip({ trackId: tt, start: S(1) }), duration: S(2) }).id
  const clipB = p.clips[b] as { visual: { effects: unknown[] } }
  clipB.visual.effects = [createEffect('glitch'), createEffect('vhs')]
  return { p, a, b, title }
}

const ctx: KeyContext = { purpose: 'preview', width: 1920, height: 1080, fps: 30, version: 'test' }

async function keyOf(p: Project, segIndex: number, c = ctx): Promise<string> {
  const seg = cacheSegments(projectDuration(p), p.settings.fps)[segIndex]
  const frames = []
  for (let i = 0; i < seg.frames; i++) frames.push(resolveFrame(p, cacheFrameTime(seg.startFrame + i, p.settings.fps)))
  return sha256Hex(segmentKeyInput(p, frames, c))
}

describe('render cache frame grid', () => {
  it('uses the export frame grid (exact NTSC rates)', () => {
    expect(cacheFrameTime(1, 30)).toBe(33333)
    expect(cacheFrameTime(1001, 29.97)).toBe(Math.round((1001 * 1e6 * 1001) / 30000))
    for (const fps of [24, 25, 29.97, 30, 59.94, 60]) {
      for (const i of [0, 1, 7, 59, 60, 1234]) {
        const t = cacheFrameTime(i, fps)
        expect(cacheFrameAt(t, fps)).toBe(i)
        expect(cacheFrameAt(t + 1, fps)).toBe(i)
        if (i > 0) expect(cacheFrameAt(t - 1, fps)).toBe(i - 1)
      }
    }
  })

  it('cuts the timeline into 2 s segments covering every frame once', () => {
    expect(segmentFrameCount(30)).toBe(60)
    expect(segmentFrameCount(29.97)).toBe(60)
    const segs = cacheSegments(S(5), 30)
    expect(segs.map((s) => [s.startFrame, s.frames])).toEqual([
      [0, 60],
      [60, 60],
      [120, 30]
    ])
    expect(totalCacheFrames(S(5), 30)).toBe(150)
    expect(segs[2].end).toBe(cacheFrameTime(150, 30))
    expect(segmentIndexAt(S(2) - 1, 30)).toBe(0)
    expect(segmentIndexAt(S(2), 30)).toBe(1)
    expect(segmentsInRange(S(5), 30, S(1), S(2.5)).map((s) => s.index)).toEqual([0, 1])
    expect(cacheSegments(0, 30)).toEqual([])
  })

  it('renders preview files at most 1080 px on the short side', () => {
    expect(previewCacheScale(1920, 1080)).toBe(1)
    expect(previewCacheScale(3840, 2160)).toBe(0.5)
    expect(previewCacheScale(1080, 1920)).toBe(1)
    expect(previewCacheScale(640, 360)).toBe(1)
  })
})

describe('render cache keys', () => {
  it('are stable for the same content and change with any visible edit', async () => {
    const { p, title, b } = setup()
    const k0 = await keyOf(p, 0)
    expect(isCacheKey(k0)).toBe(true)
    // Same content, rebuilt from scratch (e.g. after reopening): same key.
    expect(await keyOf(setup().p, 0)).toBe(k0)
    // A title colour change inside the segment changes it.
    const p2 = produce(p, (d) => {
      ;(d.clips[title] as { text: { color: string } }).text.color = '#00ff00'
    })
    expect(await keyOf(p2, 0)).not.toBe(k0)
    // Undo (back to the same content) gives the old key back: the old render is found again.
    const p3 = produce(p2, (d) => {
      ;(d.clips[title] as { text: { color: string } }).text.color = (p.clips[title] as { text: { color: string } }).text.color
    })
    expect(await keyOf(p3, 0)).toBe(k0)
    // An edit to a clip of another segment doesn't touch this one.
    const k3 = await keyOf(p, 3)
    const p4 = produce(p, (d) => {
      ;(d.clips[b] as { visual: { opacity: number } }).visual.opacity = 0.5
    })
    expect(await keyOf(p4, 0)).toBe(k0)
    expect(await keyOf(p4, 3)).not.toBe(k3)
    // Sound, names and ids don't change pictures.
    const a = Object.values(p.clips).find((c) => c.type === 'video' && c.start === 0)!.id
    const p5 = produce(p, (d) => {
      ;(d.clips[a] as { audio: { volume: number } }).audio.volume = 0.3
      d.clips[a].name = 'Renamed'
    })
    expect(await keyOf(p5, 0)).toBe(k0)
    // Render size, frame rate or app version are part of the key.
    expect(await keyOf(p, 0, { ...ctx, width: 960, height: 540 })).not.toBe(k0)
    expect(await keyOf(p, 0, { ...ctx, version: 'other' })).not.toBe(k0)
    expect(await keyOf(p, 0, { ...ctx, purpose: 'export' })).not.toBe(k0)
  })

  it('change when the media file changes on disk', async () => {
    const { p } = setup()
    const k0 = await keyOf(p, 0)
    const p2 = produce(p, (d) => {
      d.media.med_v.fileMtimeMs += 1000
    })
    expect(await keyOf(p2, 0)).not.toBe(k0)
    // Renaming the media in the library doesn't.
    const p3 = produce(p, (d) => {
      d.media.med_v.name = 'Renamed'
    })
    expect(await keyOf(p3, 0)).toBe(k0)
  })

  it('cover compound clip contents', async () => {
    const { p } = setup()
    const { createCompound } = await import('@core/timeline/compound')
    const ids = Object.keys(p.clips)
    const q = produce(p, (d) => void createCompound(d, ids))
    const k = await keyOf(q, 0)
    const seqId = Object.keys(q.sequences ?? {})[0]
    const inner = Object.values(q.sequences![seqId].clips).find((c) => c.type === 'text')!
    const q2 = produce(q, (d) => {
      ;(d.sequences![seqId].clips[inner.id] as { text: { color: string } }).text.color = '#123456'
    })
    expect(await keyOf(q2, 0)).not.toBe(k)
  })
})

describe('render cache heaviness and dependencies', () => {
  it('marks frames with stacked effects as heavy, plain footage as not', () => {
    const { p } = setup()
    expect(frameCost(resolveFrame(p, S(0.5)))).toBeLessThan(HEAVY_COST)
    expect(frameCost(resolveFrame(p, S(5)))).toBeGreaterThanOrEqual(HEAVY_COST)
  })

  it('segment dependencies change only with edits near the segment', () => {
    const { p, b, title } = setup()
    const seg0 = cacheSegments(projectDuration(p), 30)[0]
    // Push clip b far away (past the dependency window) so it isn't near segment 0.
    const far = produce(p, (d) => {
      d.clips[b].start = S(20)
    })
    const d0 = segmentDeps(far, seg0)
    const farEdit = produce(far, (d) => {
      ;(d.clips[b] as { visual: { opacity: number } }).visual.opacity = 0.2
    })
    expect(sameDeps(d0, segmentDeps(farEdit, seg0))).toBe(true)
    const nearEdit = produce(far, (d) => {
      ;(d.clips[title] as { text: { color: string } }).text.color = '#ff00ff'
    })
    expect(sameDeps(d0, segmentDeps(nearEdit, seg0))).toBe(false)
    const settingsEdit = produce(far, (d) => {
      d.settings.background = { type: 'color', color: '#ffffff' } as never
    })
    expect(sameDeps(d0, segmentDeps(settingsEdit, seg0))).toBe(false)
    // Markers / name never change pictures.
    const markerEdit = produce(far, (d) => {
      d.name = 'Other'
      d.markers.push({ id: 'm1', time: S(1), label: 'x', color: '#ffffff' } as never)
    })
    expect(sameDeps(d0, segmentDeps(markerEdit, seg0))).toBe(true)
  })

  it('merges segment states into ruler runs', () => {
    expect(
      stateRuns([
        { start: 0, end: 2, state: 'cached' },
        { start: 2, end: 4, state: 'cached' },
        { start: 4, end: 6, state: 'heavy' },
        { start: 8, end: 10, state: 'heavy' }
      ])
    ).toEqual([
      { start: 0, end: 4, state: 'cached' },
      { start: 4, end: 6, state: 'heavy' },
      { start: 8, end: 10, state: 'heavy' }
    ])
  })
})

describe('render cache keys follow imported file content (CO-011)', () => {
  it('a different LUT / font file hash under the same name changes the key; no assets = unchanged key', async () => {
    const { p } = setup()
    const plain = await keyOf(p, 0)
    expect(await keyOf(p, 0, { ...ctx, assets: undefined })).toBe(plain)
    const a = await keyOf(p, 0, { ...ctx, assets: JSON.stringify({ luts: { 'user:#x': 'aaa' }, fonts: {} }) })
    const b = await keyOf(p, 0, { ...ctx, assets: JSON.stringify({ luts: { 'user:#x': 'bbb' }, fonts: {} }) })
    const f = await keyOf(p, 0, { ...ctx, assets: JSON.stringify({ luts: {}, fonts: { inter: ['111'] } }) })
    expect(new Set([plain, a, b, f]).size).toBe(4)
  })
})
