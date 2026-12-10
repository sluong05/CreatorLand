import { describe, expect, it } from 'vitest'
import { applyColorPreset, parseColorPreset, presetFromClip } from '../../src/core/effects/colorPresets'
import { createVideoClip, createImageClip } from '../../src/core/model/factories'
import { upsertKeyframe } from '../../src/core/model/keyframes'
import { resolveFrame } from '../../src/core/composition/resolve'
import { baseProject, videoTrack } from './fixtures'

describe('colour presets (CO-015)', () => {
  const setup = () => {
    const p = baseProject()
    const a = createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: 0 })
    a.duration = 2_000_000
    a.visual.adjustments.exposure = 0.3
    a.visual.adjustments.vibrance = 0.4
    a.visual.color!.hsl.blue.saturation = -0.5
    a.visual.color!.curves.master = [{ x: 0, y: 0 }, { x: 0.5, y: 0.6 }, { x: 1, y: 1 }]
    a.visual.color!.wheels.gain.luma = 0.2
    a.visual.filter = { presetId: 'kodak-warm', intensity: 0.7 }
    a.visual.lut = { presetId: 'user:Pack/look.3dl', intensity: 0.5 }
    upsertKeyframe(a.keyframes, 'visual.adjustments.contrast', 0, 0, 'linear')
    upsertKeyframe(a.keyframes, 'visual.adjustments.contrast', 2_000_000, 0.4, 'linear')
    p.clips[a.id] = a
    return { p, a }
  }

  it('captures values at the playhead (keyframes evaluated) and round-trips through JSON', () => {
    const { a } = setup()
    const pr = presetFromClip(a, '  Warm look ', 'cpr_1', 1_000_000)
    expect(pr.name).toBe('Warm look')
    expect(pr.adjustments.exposure).toBeCloseTo(0.3)
    expect(pr.adjustments.contrast).toBeCloseTo(0.2)
    expect(pr.adjustments.vibrance).toBeCloseTo(0.4)
    expect(pr.color.hsl.blue.saturation).toBe(-0.5)
    expect(pr.color.curves.master).toHaveLength(3)
    expect(pr.filter).toEqual({ presetId: 'kodak-warm', intensity: 0.7 })
    expect(pr.lut?.presetId).toBe('user:Pack/look.3dl')
    expect(parseColorPreset(JSON.parse(JSON.stringify(pr)))).toEqual(pr)
  })

  it('rejects junk and clamps out-of-range values', () => {
    expect(parseColorPreset(null)).toBeNull()
    expect(parseColorPreset({ id: 'x', name: '' })).toBeNull()
    expect(parseColorPreset({ id: '../evil', name: 'a' })).toBeNull()
    const p = parseColorPreset({ id: 'ok', name: 'a', adjustments: { exposure: 9, blur: -3, tint: 'x' }, color: { wheels: { lift: { x: 3, y: 4, luma: 0 } } }, filter: { presetId: 5 } })!
    expect(p.adjustments.exposure).toBe(1)
    expect(p.adjustments.blur).toBe(0)
    expect(p.adjustments.tint).toBe(0)
    expect(Math.hypot(p.color.wheels.lift.x, p.color.wheels.lift.y)).toBeCloseTo(1)
    expect(p.filter).toBeNull()
  })

  it('applying reproduces the same resolved colour settings on another clip', () => {
    const { p, a } = setup()
    const pr = presetFromClip(a, 'Look', 'cpr_2', 1_000_000)
    const b = createImageClip(p.media.med_i, { trackId: videoTrack(p), start: 3_000_000 })
    b.duration = 1_000_000
    upsertKeyframe(b.keyframes, 'visual.color.hsl.red.hue', 0, 0.5, 'linear')
    upsertKeyframe(b.keyframes, 'visual.adjustments.exposure', 0, -0.5, 'linear')
    p.clips[b.id] = b
    applyColorPreset(b, pr)
    expect(b.keyframes['visual.color.hsl.red.hue']).toBeUndefined()
    expect(b.keyframes['visual.adjustments.exposure']).toBeUndefined()
    const La = resolveFrame(p, 1_000_000).layers.find((l) => l.clipId === a.id)!
    const Lb = resolveFrame(p, 3_500_000).layers.find((l) => l.clipId === b.id)!
    expect(Lb.adjustments).toEqual(La.adjustments)
    expect(Lb.color).toEqual(La.color)
    expect(Lb.filter).toEqual(La.filter)
    expect(Lb.lut).toEqual(La.lut)
  })
})
