import { describe, expect, it } from 'vitest'
import { addClip, addKeyframes, createClipForMedia, evaluateProperty, resolveFrame, validateProject, type Project, type VideoClip } from '@core/index'
import { BODY_EFFECTS, applyBodyEffect } from '@core/effects/bodyEffects'
import { S, baseProject, videoMedia, videoTrack } from './fixtures'

function setup(): { p: Project; clip: VideoClip; cutId: string } {
  const p = baseProject()
  const cut = videoMedia('med_cut', 10)
  p.media[cut.id] = cut
  const clip = addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: S(1) })) as VideoClip
  clip.sourceIn = S(2)
  clip.duration = S(4)
  clip.visual.effects.push({ id: 'fx1', type: 'vhs', enabled: true, params: { amount: 0.5 } })
  return { p, clip, cutId: cut.id }
}

function baseWith(): Project {
  const { p, clip } = setup()
  const c = p.clips[clip.id]
  delete p.clips[clip.id]
  c.id = 'c'
  p.clips.c = c
  return p
}

describe('body effects', () => {
  it('puts a muted cutout copy with the effect right above the clip, grouped', () => {
    for (const fx of ['outline', 'aura'] as const) {
      const { p, clip, cutId } = setup()
      const srcTrackIdx = p.tracks.findIndex((t) => t.id === clip.trackId)
      const [id] = applyBodyEffect(p, clip.id, cutId, fx, { hue: 120 })
      const c = p.clips[id] as VideoClip
      expect(c.mediaId).toBe(cutId)
      expect(c.sourceIn).toBe(0)
      expect(c.start).toBe(clip.start)
      expect(c.duration).toBe(clip.duration)
      expect(c.audio.muted).toBe(true)
      expect(c.visual.effects.map((e) => e.type)).toEqual([fx === 'outline' ? 'body-outline' : 'body-aura'])
      expect(c.visual.effects[0].params.hue).toBe(120)
      // Directly above the original's track.
      expect(p.tracks.findIndex((t) => t.id === c.trackId)).toBe(srcTrackIdx)
      expect(p.tracks.findIndex((t) => t.id === clip.trackId)).toBe(srcTrackIdx + 1)
      expect(c.groupId).toBeTruthy()
      expect(p.clips[clip.id].groupId).toBe(c.groupId)
      // Original untouched apart from the group.
      expect((p.clips[clip.id] as VideoClip).visual.effects.map((e) => e.type)).toEqual(['vhs'])
      expect(validateProject(p)).toEqual([])
      // The cutout is drawn on top of the original.
      const layers = resolveFrame(p, S(2)).layers.map((l) => l.clipId)
      expect(layers.indexOf(id)).toBeGreaterThan(layers.indexOf(clip.id)) // bottom-to-top
    }
  })

  it('spotlight darkens and greys the original; background blur blurs it', () => {
    const a = setup()
    applyBodyEffect(a.p, a.clip.id, a.cutId, 'spotlight')
    const o = a.p.clips[a.clip.id] as VideoClip
    expect(o.visual.effects.map((e) => e.type)).toEqual(['vhs', 'grayscale'])
    expect(o.visual.adjustments.exposure).toBeLessThan(0)
    const b = setup()
    const [pid] = applyBodyEffect(b.p, b.clip.id, b.cutId, 'background-blur')
    expect((b.p.clips[b.clip.id] as VideoClip).visual.adjustments.blur).toBeGreaterThan(0.5)
    expect((b.p.clips[pid] as VideoClip).visual.adjustments.blur).toBe(0)
  })

  it('afterimage trail: lagging, fading ghosts below the player, each on its own track', () => {
    const { p, clip, cutId } = setup()
    addKeyframes(p, clip.id, ['visual.transform.x'], 0, { values: { 'visual.transform.x': 0.2 } })
    addKeyframes(p, clip.id, ['visual.transform.x'], S(4), { values: { 'visual.transform.x': 0.8 } })
    const ids = applyBodyEffect(p, clip.id, cutId, 'trail', { ghosts: 3, delay: S(0.1) })
    expect(ids).toHaveLength(4)
    const player = p.clips[ids[0]] as VideoClip
    const ghosts = ids.slice(1).map((id) => p.clips[id] as VideoClip)
    // Ghost 1 lags least and is the most visible.
    expect(ghosts.map((g) => g.start - clip.start)).toEqual([S(0.1), S(0.2), S(0.3)])
    expect(ghosts[2].visual.opacity).toBeLessThan(ghosts[0].visual.opacity)
    expect(player.visual.effects).toEqual([])
    for (const g of ghosts) {
      expect(g.start + g.duration).toBe(clip.start + clip.duration)
      expect(g.sourceIn).toBe(0)
      // Same on-screen position as the original at the same moment.
      const t = S(3)
      expect(evaluateProperty(g, 'visual.transform.x', t - g.start)).toBeCloseTo(evaluateProperty(p.clips[clip.id], 'visual.transform.x', t - clip.start)!, 6)
    }
    const order = (id: string) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId)
    expect(order(player.id)).toBeLessThan(order(ghosts[0].id))
    expect(order(ghosts[0].id)).toBeLessThan(order(ghosts[2].id))
    expect(order(ghosts[2].id)).toBeLessThan(order(clip.id))
    expect(validateProject(p)).toEqual([])
  })

  it('Clone ×3: three grouped full-colour cutout copies beside the player, trailing it (FX-017)', () => {
    const { p, clip, cutId } = setup()
    const ids = applyBodyEffect(p, clip.id, cutId, 'clone')
    expect(ids).toHaveLength(4) // player copy + 3 clones
    const clones = ids.slice(1).map((id) => p.clips[id] as VideoClip)
    expect(clones.every((c) => c.mediaId === cutId && c.groupId === p.clips[clip.id].groupId && c.visual.effects.length === 0)).toBe(true)
    expect(clones.map((c) => Math.sign(c.visual.transform.x - 0.5))).toEqual([1, -1, 1])
    expect(clones[2].visual.transform.x).toBeGreaterThan(clones[0].visual.transform.x)
    for (let i = 1; i < 3; i++) expect(clones[i].start).toBeGreaterThan(clones[i - 1].start)
    expect(clones.every((c) => c.start + c.duration === clip.start + clip.duration)).toBe(true)
    expect(clones[0].visual.opacity).toBeLessThan(1)
    expect(validateProject(p)).toEqual([])
    // Clones are drawn under the player copy.
    const layers = resolveFrame(p, S(4)).layers.map((l) => l.clipId)
    expect(layers.indexOf(ids[0])).toBeGreaterThan(layers.indexOf(ids[1]))
    expect(applyBodyEffect(baseWith(), 'c', 'med_cut', 'clone', { clones: 9 }).length).toBe(6)
  })

  it('Flame body: a wavering fire-coloured aura layer between the player and the original', () => {
    const { p, clip, cutId } = setup()
    const [player, flame] = applyBodyEffect(p, clip.id, cutId, 'flame')
    const f = p.clips[flame] as VideoClip
    expect(f.visual.effects.map((e) => e.type)).toEqual(['body-aura', 'wave'])
    expect(f.visual.effects[0].params.hue).toBe(22)
    const idx = (id: string) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId)
    expect(idx(player)).toBeLessThan(idx(flame))
    expect(idx(flame)).toBeLessThan(idx(clip.id))
    expect((p.clips[player] as VideoClip).visual.effects).toEqual([])
  })

  it('refuses clips it cannot handle', () => {
    const { p, clip, cutId } = setup()
    expect(() => applyBodyEffect(p, clip.id, 'nope', 'outline')).toThrow()
    p.tracks.find((t) => t.id === clip.trackId)!.locked = true
    expect(() => applyBodyEffect(p, clip.id, cutId, 'outline')).toThrow(/locked/)
    expect(BODY_EFFECTS.map((b) => b.id)).toEqual(['outline', 'aura', 'spotlight', 'background-blur', 'trail', 'clone', 'flame'])
  })
})
