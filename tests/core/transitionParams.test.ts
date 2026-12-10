import { describe, expect, it } from 'vitest'
import { addClip, createClipForMedia, resolveFrame, setTransition, updateTransition, validateProject, type VideoClip } from '@core/index'
import { applyTransitionParams, cleanTransitionParams, easeTransition, TRANSITION_EASINGS } from '@core/effects/transitionParams'
import { styleForTransition, transitionStyle } from '@core/composition/resolve'
import { S, baseProject, videoTrack } from './fixtures'

function pair() {
  const p = baseProject()
  const tr = videoTrack(p)
  const a = addClip(p, createClipForMedia(p.media.med_v, { trackId: tr, start: 0 })) as VideoClip
  a.duration = S(2)
  const b = addClip(p, createClipForMedia(p.media.med_v, { trackId: tr, start: S(2) })) as VideoClip
  b.duration = S(2)
  return { p, a, b }
}

describe('transition easing (TR-017)', () => {
  it('snap is much slower at the start, ends exact', () => {
    expect(easeTransition(0.25, 'snap')).toBeLessThan(0.08)
    expect(easeTransition(0.75, 'snap')).toBeGreaterThan(0.92)
    for (const e of TRANSITION_EASINGS) {
      expect(easeTransition(0, e.id)).toBe(0)
      expect(easeTransition(1, e.id)).toBe(1)
    }
    expect(easeTransition(0.25, 'linear')).toBe(0.25)
    expect(easeTransition(0.25, undefined)).toBe(0.25)
    expect(easeTransition(0.5, 'ease-in')).toBeLessThan(0.5)
    expect(easeTransition(0.5, 'ease-out')).toBeGreaterThan(0.5)
  })

  it('the resolver uses the eased progress (cross dissolve opacity)', () => {
    const { p, a, b } = pair()
    const id = setTransition(p, a.id, b.id, 'cross-dissolve', S(1))
    const at = S(1.75) // a quarter of the way through the 1.5 .. 2.5 s window
    const linear = resolveFrame(p, at).layers.find((l) => l.clipId === b.id)!.transition!.opacityMul
    expect(linear).toBeCloseTo(0.25, 2)
    updateTransition(p, id, { easing: 'snap' })
    expect(p.transitions[id].easing).toBe('snap')
    const snapped = resolveFrame(p, at).layers.find((l) => l.clipId === b.id)!.transition!.opacityMul
    expect(snapped).toBeLessThan(0.08)
    updateTransition(p, id, { easing: 'linear' })
    expect(p.transitions[id].easing).toBeUndefined()
    expect(validateProject(p)).toEqual([])
  })
})

describe('transition parameters (TR-016)', () => {
  it('dip to colour: red midpoint', () => {
    const { p, a, b } = pair()
    const id = setTransition(p, a.id, b.id, 'fade-black', S(1))
    updateTransition(p, id, { params: { color: '#ff0000' } })
    const mid = resolveFrame(p, S(2) - 1).layers.find((l) => l.clipId === a.id)!.transition!
    expect(mid.tintColor).toBe('#ff0000')
    expect(mid.tintAmount).toBeGreaterThan(0.99)
    updateTransition(p, id, { params: null })
    expect(p.transitions[id].params).toBeUndefined()
    expect(resolveFrame(p, S(2) - 1).layers.find((l) => l.clipId === a.id)!.transition!.tintColor).toBe('#000000')
  })

  it('strength scales blur and zoom; bad values are dropped', () => {
    const base = transitionStyle('blur', 0.5, 'from')
    expect(applyTransitionParams(base, 'blur', { strength: 2 }).blur).toBeCloseTo(base.blur * 2)
    const z = transitionStyle('zoom', 0.5, 'from')
    expect(applyTransitionParams(z, 'zoom', { strength: 0 }).scaleMul).toBe(1)
    expect(cleanTransitionParams({ color: 'red', strength: 9 })).toEqual({ strength: 2 })
    expect(cleanTransitionParams({ color: 'nope' })).toBeUndefined()
    // Options that don't apply to a style are ignored.
    const wipe = transitionStyle('wipe-left', 0.5, 'to')
    expect(applyTransitionParams(wipe, 'wipe-left', { color: '#ff0000', strength: 2 })).toEqual(wipe)
    expect(styleForTransition({ type: 'flash', params: { color: '#00ff00' } }, 0.5, 'from').tintColor).toBe('#00ff00')
  })
})
