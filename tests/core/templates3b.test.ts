/** Stream 3b-prefs: template text fields (TP-007), user ordering (TP-005), presets files (TP-023). */
import { describe, expect, it } from 'vitest'
import { addClip, addTrack, applyEditTemplate, createEditTemplate, createProject, createTextClip, createVideoClip, parseEditTemplate, type TextClip } from '@core/index'
import { defaultTextSlots, duplicateEditTemplate, templateTextFields } from '@core/templates/editTemplates'
import { inUserOrder, moveInOrder } from '@core/templates/ordering'
import { buildPresetsFile, freshId, parsePresetsFile } from '@core/templates/presetsFile'
import { parseTemplate, templateFromClips } from '@core/text/templates'
import { S, baseProject, videoMedia, videoTrack } from './fixtures'

function introWithTitles() {
  const p = baseProject()
  addClip(p, { ...createVideoClip(p.media.med_v, { trackId: videoTrack(p), start: 0 }), duration: S(4) })
  const t = addTrack(p, 'text')
  const sub = addTrack(p, 'text')
  sub.subtitles = true
  const title = addClip(p, { ...createTextClip({ trackId: t.id, start: S(1) }, { content: 'GAME DAY' }), duration: S(2) })
  const tag = addClip(p, { ...createTextClip({ trackId: t.id, start: 0 }, { content: 'Season 3' }), duration: S(1) })
  const caption = addClip(p, { ...createTextClip({ trackId: sub.id, start: 0 }, { content: 'hello' }), duration: S(1) })
  return { p, title: title.id, tag: tag.id, caption: caption.id }
}

describe('editable text in edit templates (TP-007)', () => {
  it('lists the non-subtitle text clips in time order and fills them on apply', () => {
    const { p } = introWithTitles()
    const tpl = createEditTemplate(p, [], { name: 'Intro', kind: 'intro' })
    const fields = templateTextFields(tpl)
    expect(fields.map((f) => [f.label, f.text])).toEqual([
      ['Text 1', 'Season 3'],
      ['Text 2', 'GAME DAY']
    ])
    const target = createProject('T')
    target.media.new1 = videoMedia('new1', 6, { path: '/tmp/new1.mp4' })
    const r = applyEditTemplate(target, tpl, { at: 0, ripple: true, texts: { [fields[1].clipId]: 'Match day', [fields[0].clipId]: '   ' } })
    const texts = r.clipIds.map((id) => target.clips[id]).filter((c): c is TextClip => c.type === 'text').map((c) => c.text.content).sort()
    expect(texts).toEqual(['Match day', 'Season 3', 'hello'])
    expect(() => applyEditTemplate(createProject('U'), tpl, { at: 0, ripple: true, texts: { nope: 'x' } })).toThrow(/text field/)
  })
  it("does not carry the project's media stars into a template or back out of it", () => {
    const { p } = introWithTitles()
    p.media.med_v.favorite = true
    const tpl = createEditTemplate(p, [], { name: 'Intro' })
    expect(Object.values(tpl.project.media).some((m) => m.favorite)).toBe(false)
    const legacy = { ...tpl, project: { ...tpl.project, media: Object.fromEntries(Object.entries(tpl.project.media).map(([k, m]) => [k, { ...m, favorite: true }])) } }
    const target = createProject('T')
    applyEditTemplate(target, legacy, { at: 0, ripple: true })
    expect(Object.values(target.media).some((m) => m.favorite)).toBe(false)
  })
  it('keeps text slots through save / load; older templates default to every text clip', () => {
    const { p, caption } = introWithTitles()
    const tpl = createEditTemplate(p, [], { name: 'Intro' })
    expect(tpl.textSlots).not.toContain(caption)
    const round = parseEditTemplate(JSON.parse(JSON.stringify({ ...tpl, textSlots: [tpl.textSlots![0], 'gone'] })))!
    expect(round.textSlots).toEqual([tpl.textSlots![0]])
    const { textSlots: _t, ...old } = tpl
    const legacy = parseEditTemplate(JSON.parse(JSON.stringify(old)))!
    expect(legacy.textSlots).toBeUndefined()
    expect(templateTextFields(legacy)).toHaveLength(2)
    expect(defaultTextSlots(legacy.project)).toHaveLength(2)
  })
})

describe('rename / duplicate / reorder user templates (TP-005)', () => {
  const list = [
    { id: 'a', createdAt: '2026-01-03' },
    { id: 'b', createdAt: '2026-01-02' },
    { id: 'c', createdAt: '2026-01-01' }
  ]
  const byDate = (x: { createdAt: string }, y: { createdAt: string }) => y.createdAt.localeCompare(x.createdAt)
  it('moves items and renumbers', () => {
    const ordered = inUserOrder(list, byDate)
    expect(ordered.map((t) => t.id)).toEqual(['a', 'b', 'c'])
    const ch = moveInOrder(ordered, 'c', -Infinity)
    expect(ch).toEqual([
      { id: 'c', order: 0 },
      { id: 'a', order: 1 },
      { id: 'b', order: 2 }
    ])
    const next = list.map((t) => ({ ...t, order: ch.find((c) => c.id === t.id)?.order }))
    expect(inUserOrder(next, byDate).map((t) => t.id)).toEqual(['c', 'a', 'b'])
    expect(moveInOrder(inUserOrder(next, byDate), 'b', 1)).toEqual([])
    expect(moveInOrder(inUserOrder(next, byDate), 'c', 1).map((c) => c.id)).toEqual(['a', 'c'])
    expect(moveInOrder(next, 'zzz', 1)).toEqual([])
  })
  it('order survives the parsers; duplicates get a new id and no order', () => {
    const { p } = introWithTitles()
    const tpl = { ...createEditTemplate(p, [], { name: 'Intro' }), order: 3 }
    expect(parseEditTemplate(JSON.parse(JSON.stringify(tpl)))!.order).toBe(3)
    const dup = duplicateEditTemplate(tpl, 'Intro copy')
    expect(dup.id).not.toBe(tpl.id)
    expect(dup.name).toBe('Intro copy')
    expect(dup.order).toBeUndefined()
    const text = templateFromClips(p, Object.keys(p.clips).filter((id) => p.clips[id].type === 'text'), 'Titles')
    expect(parseTemplate({ ...text, order: 2 })!.order).toBe(2)
    expect(parseTemplate({ ...text, order: 'x' })!.order).toBeUndefined()
  })
})

describe('presets files (TP-023)', () => {
  it('round-trips text templates, styles, colour and export presets and skips bad items', () => {
    const { p } = introWithTitles()
    const text = templateFromClips(p, Object.keys(p.clips).filter((id) => p.clips[id].type === 'text'), 'Titles')
    const json = buildPresetsFile({
      textTemplates: [{ ...text, order: 4 }],
      textStyles: [{ id: 'st1', name: 'Bold', kind: 'text', style: { fontWeight: 800 } as never, createdAt: 1 }],
      colorPresets: [{ id: 'cp1', name: 'Warm', adjustments: { temperature: 0.2 }, color: undefined as never, filter: null, lut: null }],
      exportPresets: [{ id: 'user:x', name: 'Shorts', size: { width: 1080, height: 1920 }, fps: 30, settings: { videoCodec: 'h264' } as never }]
    })
    const back = parsePresetsFile(json)
    expect(back.textTemplates).toHaveLength(1)
    expect(back.textTemplates[0].name).toBe('Titles')
    expect(back.textTemplates[0].order).toBeUndefined()
    expect(back.textStyles.map((s) => s.name)).toEqual(['Bold'])
    expect(back.colorPresets.map((s) => s.name)).toEqual(['Warm'])
    expect(back.exportPresets.map((s) => s.name)).toEqual(['Shorts'])
    expect(back.skipped).toBe(0)
    const bad = JSON.parse(json)
    bad.textStyles.push({ id: 1 })
    bad.exportPresets.push({ id: 'nope' })
    bad.textTemplates.push({ name: 'x', items: [] })
    expect(parsePresetsFile(JSON.stringify(bad)).skipped).toBe(3)
    expect(() => parsePresetsFile('{"format":"other"}')).toThrow(/not a CreatorLand presets file/)
    expect(() => parsePresetsFile('garbage')).toThrow(/not a CreatorLand presets file/)
    expect(() => parsePresetsFile(JSON.stringify({ ...JSON.parse(json), version: 9 }))).toThrow(/newer/)
    expect(freshId('a', new Set(['a']), () => 'b')).toBe('b')
    expect(freshId('c', new Set(['a']), () => 'b')).toBe('c')
  })
})
