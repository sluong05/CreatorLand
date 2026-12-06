import { describe, expect, it } from 'vitest'
import {
  BUILT_IN_TEMPLATES,
  addClip,
  addSubtitleCue,
  addTrack,
  applySubtitleStyleToTrack,
  createClipForMedia,
  createProject,
  createShapeClip,
  createTextClip,
  createTextProps,
  formatSrtTime,
  importSubtitleCues,
  insertTemplate,
  layoutText,
  normalizeCues,
  parseSrt,
  parseTemplate,
  resolveFrame,
  estimateTextSize,
  revealLines,
  serializeSrt,
  subtitleCuesFromTrack,
  templateDuration,
  templateFromClips,
  validateProject,
  type TextClip
} from '@core/index'
import { S, baseProject, videoTrack } from './fixtures'

// 10px per character, simple and exact.
const mono = (line: string) => [...line].length * 10

describe('text layout', () => {
  it('keeps explicit line breaks and applies uppercase', () => {
    const t = createTextProps({ content: 'ab\ncde', uppercase: true, fontSize: 0.1, lineHeight: 1.5 })
    const l = layoutText(t, 1000, 1000, mono)
    expect(l.lines.map((x) => x.text)).toEqual(['AB', 'CDE'])
    expect(l.width).toBe(30)
    expect(l.height).toBe(300) // 2 lines × 100px × 1.5
    expect(l.charCount).toBe(5)
  })

  it('word-wraps to wrapWidth and breaks words that are too long', () => {
    const t = createTextProps({ content: 'the quick brown fox', wrapWidth: 0.1 }) // 100px = 10 chars
    expect(layoutText(t, 1000, 1000, mono).lines.map((x) => x.text)).toEqual(['the quick', 'brown fox'])
    const long = createTextProps({ content: 'abcdefghijklmnop', wrapWidth: 0.05 })
    expect(layoutText(long, 1000, 1000, mono).lines.map((x) => x.text)).toEqual(['abcde', 'fghij', 'klmno', 'p'])
  })

  it('reveals characters across lines for the typewriter effect', () => {
    const l = layoutText(createTextProps({ content: 'abcd\nefgh' }), 1000, 1000, mono)
    expect(revealLines(l, 0)).toEqual(['', ''])
    expect(revealLines(l, 0.5)).toEqual(['abcd', ''])
    expect(revealLines(l, 0.75)).toEqual(['abcd', 'ef'])
    expect(revealLines(l, 1)).toEqual(['abcd', 'efgh'])
  })
})

describe('curved text', () => {
  const content = 'ABCDEFGHIJ' // 100px wide with the mono measurer
  const straight = layoutText(createTextProps({ content, fontSize: 0.02, lineHeight: 1 }), 1000, 1000, mono) // 20px tall

  it('stays straight (no glyphs) at curve 0', () => {
    expect(layoutText(createTextProps({ content, curve: 0 }), 1000, 1000, mono).glyphs).toBeUndefined()
  })

  it('arches up for a positive curve: ends lower than the middle, rotated outward, symmetric', () => {
    const l = layoutText(createTextProps({ content, fontSize: 0.02, lineHeight: 1, curve: 0.5 }), 1000, 1000, mono)
    const g = l.glyphs!
    expect(g.map((x) => x.ch).join('')).toBe(content)
    expect(l.charCount).toBe(10)
    expect(g[0].y).toBeGreaterThan(g[4].y)
    expect(g[9].y).toBeCloseTo(g[0].y, 6)
    expect(g[0].x).toBeCloseTo(-g[9].x, 6)
    expect(g[0].rotation).toBeLessThan(0)
    expect(g[9].rotation).toBeGreaterThan(0)
    // Bending makes the block narrower and taller than the straight line.
    expect(l.width).toBeLessThan(straight.width)
    expect(l.height).toBeGreaterThan(straight.height)
    // Glyphs are centered on the box.
    for (const x of g) {
      expect(Math.abs(x.x)).toBeLessThanOrEqual(l.width / 2)
      expect(Math.abs(x.y)).toBeLessThanOrEqual(l.height / 2)
    }
  })

  it('bends down for a negative curve (mirror image)', () => {
    const up = layoutText(createTextProps({ content, fontSize: 0.02, lineHeight: 1, curve: 0.5 }), 1000, 1000, mono)
    const down = layoutText(createTextProps({ content, fontSize: 0.02, lineHeight: 1, curve: -0.5 }), 1000, 1000, mono)
    expect(down.glyphs![0].y).toBeLessThan(down.glyphs![4].y)
    expect(down.glyphs![0].rotation).toBeGreaterThan(0)
    expect(down.width).toBe(up.width)
    down.glyphs!.forEach((g, i) => expect(g.y).toBeCloseTo(-up.glyphs![i].y, 6))
  })

  it('spans 270° at full curve, so the block is about a circle across', () => {
    const l = layoutText(createTextProps({ content, fontSize: 0.02, lineHeight: 1, curve: 1 }), 1000, 1000, mono)
    const r = 100 / (Math.PI * 1.5)
    expect(l.width).toBeGreaterThan(2 * r)
    expect(l.width).toBeLessThan(2 * (r + 10) + 2)
  })

  it('resolves a curved, typewriter-animated clip: arc-sized box, partial reveal', () => {
    const p = baseProject()
    const c = addClip(p, createTextClip({ trackId: videoTrack(p), start: 0 }, { content: 'Road to 8 UTR', curve: 0.6 }, S(4))) as TextClip
    c.visual.animationIn = { preset: 'typewriter', duration: S(1) }
    const flat = estimateTextSize({ ...c.text, curve: 0 }, p.settings.height, p.settings.width)
    const L = resolveFrame(p, S(0.5)).layers[0]
    expect(L.textReveal).toBeCloseTo(0.5)
    expect(L.text?.curve).toBe(0.6)
    expect(L.box.width).toBeLessThan(flat.width)
    expect(L.box.height).toBeGreaterThan(flat.height)
  })
})

describe('text animations and anchoring in the resolver', () => {
  const setup = () => {
    const p = baseProject()
    const c = addClip(p, createTextClip({ trackId: videoTrack(p), start: 0 }, { content: 'Hello' }, S(4))) as TextClip
    return { p, c }
  }

  it('typewriter reveals text linearly and hides it on the way out', () => {
    const { p, c } = setup()
    c.visual.animationIn = { preset: 'typewriter', duration: S(1) }
    c.visual.animationOut = { preset: 'typewriter', duration: S(1) }
    expect(resolveFrame(p, 0).layers[0].textReveal).toBe(0)
    expect(resolveFrame(p, S(0.5)).layers[0].textReveal).toBeCloseTo(0.5)
    expect(resolveFrame(p, S(2)).layers[0].textReveal).toBe(1)
    expect(resolveFrame(p, S(3.5)).layers[0].textReveal).toBeCloseTo(0.5)
    expect(resolveFrame(p, S(2)).layers[0].opacity).toBe(1)
  })

  it('pop scales up from half size with overshoot; rise slides up and fades', () => {
    const { p, c } = setup()
    c.visual.animationIn = { preset: 'pop', duration: S(1) }
    const at = (t: number) => resolveFrame(p, S(t)).layers[0]
    const full = resolveFrame(p, S(2)).layers[0].box.width
    expect(at(0).box.width).toBeCloseTo(full * 0.5)
    expect(at(0.35).box.width).toBeGreaterThan(full * 1.03) // overshoot
    expect(at(2).box.width).toBeCloseTo(full)
    c.visual.animationIn = { preset: 'rise', duration: S(1) }
    expect(at(0).box.cy).toBeCloseTo(540 + 0.06 * 1080)
    expect(at(0).opacity).toBe(0)
    expect(at(1.5).box.cy).toBeCloseTo(540)
  })

  it("anchor 'align' pins the left/right edge at transform.x", () => {
    const { p, c } = setup()
    c.text.align = 'left'
    c.text.anchor = 'align'
    c.visual.transform.x = 0.1
    const b = resolveFrame(p, S(1)).layers[0].box
    expect(b.cx - b.width / 2).toBeCloseTo(192)
    c.text.align = 'right'
    const r = resolveFrame(p, S(1)).layers[0].box
    expect(r.cx + r.width / 2).toBeCloseTo(192)
    c.text.content = 'Hello there, longer'
    const r2 = resolveFrame(p, S(1)).layers[0].box
    expect(r2.cx + r2.width / 2).toBeCloseTo(192)
  })

  it('wrapping makes the resolved box taller, not wider', () => {
    const { p, c } = setup()
    c.text.content = 'a fairly long subtitle line that should wrap onto more lines'
    const wide = resolveFrame(p, S(1)).layers[0].box
    c.text.wrapWidth = 0.4
    const wrapped = resolveFrame(p, S(1)).layers[0].box
    expect(wrapped.width).toBeLessThanOrEqual(0.4 * 1920)
    expect(wrapped.height).toBeGreaterThan(wide.height)
  })
})

describe('SRT', () => {
  const sample = '﻿1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hello</i> there\r\nsecond line\r\n\r\n2\r\n00:00:04.2 --> 00:00:05,000 X1:10\r\nNext\r\n3\r\n00:00:06,000 --> 00:00:07,000\r\nNo blank line before\r\n\r\n\r\n4\r\n00:00:09,000 --> 00:00:08,000\r\nbackwards, dropped\r\n'

  it('parses real-world quirks', () => {
    const cues = parseSrt(sample)
    expect(cues).toEqual([
      { start: S(1), end: S(3.5), text: 'Hello there\nsecond line' },
      { start: S(4.2), end: S(5), text: 'Next' },
      { start: S(6), end: S(7), text: 'No blank line before' }
    ])
  })

  it('round-trips through serialize', () => {
    const cues = parseSrt(sample)
    const out = serializeSrt(cues)
    expect(out.startsWith('1\n00:00:01,000 --> 00:00:03,500\nHello there\nsecond line\n')).toBe(true)
    expect(parseSrt(out)).toEqual(cues)
    expect(formatSrtTime(S(3723.0456))).toBe('01:02:03,046')
  })

  it('normalizes overlapping cues', () => {
    const n = normalizeCues([
      { start: S(1), end: S(4), text: 'a' },
      { start: S(3), end: S(5), text: 'b' },
      { start: S(3), end: S(4), text: 'c' }
    ])
    expect(n).toEqual([
      { start: S(1), end: S(3), text: 'a' },
      { start: S(3), end: S(4), text: 'c' },
      { start: S(4), end: S(5), text: 'b' }
    ])
    // A cue completely hidden behind the previous one is merged into it.
    expect(normalizeCues([
      { start: S(1), end: S(4), text: 'a' },
      { start: S(1.0005), end: S(4), text: 'b' }
    ])).toEqual([{ start: S(1), end: S(4), text: 'a\nb' }])
  })
})

describe('subtitle tracks', () => {
  it('imports cues to a new subtitle track and exports them back', () => {
    const p = baseProject()
    const r = importSubtitleCues(p, parseSrt('1\n00:00:01,000 --> 00:00:02,000\nOne\n\n2\n00:00:01,500 --> 00:00:03,000\nTwo\n'), { offset: S(10) })
    expect(validateProject(p)).toEqual([])
    expect(p.tracks[0].id).toBe(r.trackId)
    expect(p.tracks[0].subtitles).toBe(true)
    expect(r.clipIds).toHaveLength(2)
    expect(r.adjusted).toBe(1)
    expect(subtitleCuesFromTrack(p, r.trackId)).toEqual([
      { start: S(11), end: S(11.5), text: 'One' },
      { start: S(11.5), end: S(13), text: 'Two' }
    ])
  })

  it('adds manual cues that inherit the track style and fit before the next cue', () => {
    const p = baseProject()
    const first = addSubtitleCue(p, S(0), { text: 'first' })
    first.text.color = '#ff0000'
    first.visual.transform.y = 0.1
    addSubtitleCue(p, S(5), { text: 'later' })
    const mid = addSubtitleCue(p, S(4))
    expect(mid.duration).toBe(S(1))
    expect(mid.text.color).toBe('#ff0000')
    expect(mid.visual.transform.y).toBe(0.1)
    expect(() => addSubtitleCue(p, S(4.5))).toThrow(/already a subtitle/)
    expect(validateProject(p)).toEqual([])
    const last = Object.values(p.clips).find((c) => c.type === 'text' && c.text.content === 'later') as TextClip
    last.text.fontSize = 0.2
    expect(applySubtitleStyleToTrack(p, last.id)).toBe(2)
    expect((p.clips[first.id] as TextClip).text).toMatchObject({ fontSize: 0.2, content: 'first' })
  })

  it('refuses empty imports', () => {
    expect(() => importSubtitleCues(baseProject(), [])).toThrow(/No subtitles/)
  })
})

describe('graphic templates', () => {
  it('every built-in inserts cleanly with rows in stacking order', () => {
    for (const tpl of BUILT_IN_TEMPLATES) {
      const p = baseProject()
      addClip(p, createClipForMedia(p.media.med_v, { trackId: videoTrack(p), start: 0 }))
      const ids = insertTemplate(p, tpl, S(1))
      expect(validateProject(p), tpl.name).toEqual([])
      expect(ids).toHaveLength(tpl.items.length)
      // Visible layers: template layers sit above the video, and row 0 is drawn last (on top).
      const t = S(1) + templateDuration(tpl) / 2
      const layers = resolveFrame(p, t).layers
      expect(layers[0].type, tpl.name).toBe('video')
      const topRowClip = ids[ids.length - 1]
      const rowOf = new Map(ids.map((id, i) => [id, i]))
      if (layers.some((l) => l.clipId === topRowClip)) expect(rowOf.has(layers[layers.length - 1].clipId)).toBe(true)
      if (ids.length > 1) expect(new Set(ids.map((id) => p.clips[id].groupId)).size).toBe(1)
    }
  })

  it('reuses free text tracks above existing content and keeps the order', () => {
    const p = createProject('T')
    const lowerThird = BUILT_IN_TEMPLATES.find((t) => t.id === 'builtin-lower-third')!
    const a = insertTemplate(p, lowerThird, 0)
    const b = insertTemplate(p, lowerThird, S(10)) // same rows, later in time: reuse the tracks
    expect(validateProject(p)).toEqual([])
    expect(a.map((id) => p.clips[id].trackId)).toEqual(b.map((id) => p.clips[id].trackId))
    const textTracks = p.tracks.filter((t) => t.kind === 'text')
    expect(textTracks).toHaveLength(4)
    // Rows keep their stacking order: name (row 0) above role, accent bar and background.
    const idx = a.map((id) => p.tracks.findIndex((t) => t.id === p.clips[id].trackId))
    expect(idx).toEqual([...idx].sort((x, y) => y - x)) // inserted bottom row first
    expect(new Set(idx).size).toBe(4)
    // The audio track stays the bottom track.
    expect(p.tracks[p.tracks.length - 1].kind).toBe('audio')
  })

  it('saves a selection as a template that round-trips through JSON', () => {
    const p = baseProject()
    const top = p.tracks[0].id
    const t1 = addClip(p, createTextClip({ trackId: top, start: S(2) }, { content: 'Score' }, S(3)))
    const s1 = addClip(p, createShapeClip({ trackId: addTrack(p, 'text', 1).id, start: S(3) }, 'ellipse', S(2)))
    const tpl = templateFromClips(p, [t1.id, s1.id, 'missing'], ' Scorebug ')
    expect(tpl.name).toBe('Scorebug')
    expect(tpl.items.map((i) => [i.row, i.offset, i.clip.type])).toEqual([
      [0, 0, 'text'],
      [1, S(1), 'shape']
    ])
    const parsed = parseTemplate(JSON.parse(JSON.stringify(tpl)))!
    expect(parsed.items).toHaveLength(2)
    const q = createProject('Q')
    insertTemplate(q, parsed, S(5))
    expect(validateProject(q)).toEqual([])
    expect(Object.values(q.clips).map((c) => c.start).sort()).toEqual([S(5), S(6)])
  })

  it('parseTemplate rejects junk and fills defaults', () => {
    expect(parseTemplate(null)).toBeNull()
    expect(parseTemplate({ name: 'x', items: [{ clip: { type: 'video', duration: 5 } }] })).toBeNull()
    const t = parseTemplate({ name: 'x', items: [{ row: 0, offset: 0, clip: { type: 'text', duration: S(1), text: { content: 'hi' } } }] })!
    expect(t.items[0].clip.type).toBe('text')
    expect((t.items[0].clip as TextClip).text.fontSize).toBeGreaterThan(0)
    expect(t.items[0].clip.visual.transform.x).toBe(0.5)
  })
})
