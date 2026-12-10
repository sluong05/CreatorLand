import { describe, expect, it } from 'vitest'
import { addClip, addTrack, createProject, createTextClip, createTextProps, resolveFrame, type TextClip } from '@core/index'
import { addKeyframes } from '@core/timeline/keyframeOps'
import { evaluateProperty } from '@core/model/keyframes'
import {
  TEXT_STYLE_PRESETS,
  applyTextStyle,
  bubbleBody,
  extractTextStyle,
  glowPasses,
  gradientLine,
  lookOverflow,
  normalizeSavedStyle,
  strokePasses
} from '@core/text/textLook'
import { CHAR_PRESETS, cursorState, glyphLook, isCharPreset, scrambleChar, staggered } from '@core/text/charAnim'
import { textPropsAt } from '@core/text/textKeyframes'
import { S } from './fixtures'

function textProject(content = 'Hello world') {
  const p = createProject('T')
  const track = addTrack(p, 'text', 0)
  const clip = addClip(p, createTextClip({ trackId: track.id, start: 0 }, { content }, S(4))) as TextClip
  return { p, clip }
}

describe('text style presets (TX-019 / TP-012)', () => {
  it('ships about 20 original presets with unique ids', () => {
    expect(TEXT_STYLE_PRESETS.length).toBeGreaterThanOrEqual(20)
    expect(new Set(TEXT_STYLE_PRESETS.map((p) => p.id)).size).toBe(TEXT_STYLE_PRESETS.length)
  })

  it('applying a preset changes the look but not content, wrap, anchor or curve', () => {
    const t = createTextProps({ content: 'Keep me', wrapWidth: 0.5, anchor: 'align', curve: 0.3, color: '#123456' })
    t.words = [{ text: 'Keep', start: 0, end: 10 }, { text: 'me', start: 10, end: 20 }]
    const punch = TEXT_STYLE_PRESETS.find((p) => p.id === 'yellow-punch')!
    applyTextStyle(t, punch.style)
    expect(t.content).toBe('Keep me')
    expect(t.wrapWidth).toBe(0.5)
    expect(t.anchor).toBe('align')
    expect(t.curve).toBe(0.3)
    expect(t.words).toHaveLength(2)
    expect(t.color).toBe('#FFD43B')
    expect(t.stroke.enabled).toBe(true)
  })

  it('a preset resets extras left by another preset', () => {
    const t = createTextProps({ content: 'x' })
    applyTextStyle(t, TEXT_STYLE_PRESETS.find((p) => p.id === 'neon-cyan')!.style)
    expect(t.glow).toBeTruthy()
    applyTextStyle(t, TEXT_STYLE_PRESETS.find((p) => p.id === 'bold-outline')!.style)
    expect(t.glow).toBeNull()
  })

  it('extract + apply round-trips a style and ignores malformed values', () => {
    const src = createTextProps({ content: 'a', color: '#ff0000', fontSize: 0.09, glow: { color: '#00ff00', radius: 0.3, strength: 0.5 } })
    const style = extractTextStyle(src)
    expect('content' in style).toBe(false)
    const dst = createTextProps({ content: 'b' })
    applyTextStyle(dst, style)
    expect(dst.color).toBe('#ff0000')
    expect(dst.fontSize).toBe(0.09)
    expect(dst.glow?.color).toBe('#00ff00')
    applyTextStyle(dst, { fontSize: -1, color: 5 as unknown as string, gradient: { colors: ['#fff'], angle: 0 } })
    expect(dst.fontSize).toBe(0.09)
    expect(dst.color).toBe('#ff0000')
    expect(dst.gradient).toBeUndefined()
  })

  it('normalizes saved styles and rejects junk', () => {
    expect(normalizeSavedStyle(null)).toBeNull()
    expect(normalizeSavedStyle({ id: '', name: 'x', style: {} })).toBeNull()
    const s = normalizeSavedStyle({ id: 's1', name: 'My yellow pop', kind: 'caption', style: { color: '#fff000', content: 'nope' }, wordStyle: { animation: 'pop', color: '#ff0', boxColor: 3, scale: 1.3 } })
    expect(s?.kind).toBe('caption')
    expect(s?.style).toEqual({ color: '#fff000' })
    expect(s?.wordStyle).toEqual({ animation: 'pop', color: '#ff0', boxColor: '#7C3AED', scale: 1.3 })
  })
})

describe('text fills (TX-013 / TX-015 / TX-018 / TX-021)', () => {
  it('gradient line spans the box along its angle', () => {
    expect(gradientLine(0, 200, 100)).toEqual([-100, -0, 100, 0])
    const [, y0, , y1] = gradientLine(90, 200, 100)
    expect(y0).toBeCloseTo(-50)
    expect(y1).toBeCloseTo(50)
  })

  it('stacked outlines are drawn outermost first, each ring wider', () => {
    const passes = strokePasses({ stroke: { enabled: true, color: '#fff', width: 0.1 }, extraStrokes: [{ color: '#f00', width: 0.05 }, { color: '#000', width: 0.05 }] })
    expect(passes.map((p) => p.color)).toEqual(['#000', '#f00', '#fff'])
    expect(passes.map((p) => +p.width.toFixed(3))).toEqual([0.3, 0.2, 0.1])
    expect(strokePasses({ stroke: { enabled: false, color: '#fff', width: 0.1 }, extraStrokes: [{ color: '#f00', width: 0.05 }] })[0].width).toBeCloseTo(0.1)
  })

  it('glow has passes that fall off and none when off', () => {
    const g = glowPasses({ color: '#0ff', radius: 0.4, strength: 1 }, 100)
    expect(g.length).toBe(3)
    expect(g[0].blur).toBeGreaterThan(g[2].blur)
    expect(glowPasses({ color: '#0ff', radius: 0.4, strength: 1 }, 100, 10)[0].spread).toBeCloseTo(20)
    expect(glowPasses({ color: '#0ff', radius: 0, strength: 1 }, 100)).toEqual([])
  })

  it('a bubble grows with the text and adds overflow', () => {
    const b = { kind: 'speech' as const, fill: '#fff', stroke: '#000', strokeWidth: 0.05, padding: 0.4, tail: 0 }
    expect(bubbleBody(b, 400, 100, 50).width).toBeGreaterThan(bubbleBody(b, 200, 100, 50).width)
    const t = createTextProps({ content: 'x', bubble: b })
    expect(lookOverflow(t, 50, 200, 50).y).toBeGreaterThan(20)
  })
})

describe('per-character animations (TX-026)', () => {
  it('has 10 presets recognised as character presets', () => {
    expect(CHAR_PRESETS).toHaveLength(10)
    expect(CHAR_PRESETS.every((p) => isCharPreset(p.id))).toBe(true)
    expect(isCharPreset('fade')).toBe(false)
  })

  it('staggers glyphs: early letters arrive first, all rest at the end', () => {
    const a = { preset: 'chars-wave' as const, progress: 0.4, entering: true }
    const first = glyphLook(a, 0, 10)
    const last = glyphLook(a, 9, 10)
    expect(first.alpha).toBeGreaterThan(last.alpha)
    for (let i = 0; i < 10; i++) expect(glyphLook({ ...a, progress: 1 }, i, 10)).toMatchObject({ visible: true, alpha: 1, dy: 0, scale: 1 })
    expect(staggered(0, 0, 1)).toBe(0)
  })

  it('wave lifts letters in sequence', () => {
    const a = { preset: 'chars-wave' as const, progress: 0.3, entering: true }
    // The first letter is mid-arc (lifted, negative dy) while the last hasn't started.
    expect(glyphLook(a, 0, 8).dy).toBeLessThan(0)
    expect(glyphLook(a, 7, 8).alpha).toBe(0)
  })

  it('out animations leave in order and end invisible', () => {
    const a = { preset: 'chars-fade' as const, progress: 1, entering: false }
    expect(glyphLook(a, 3, 5).alpha).toBe(0)
    expect(glyphLook({ ...a, progress: 0 }, 3, 5).alpha).toBe(1)
  })

  it('typewriter with cursor shows a growing prefix and a cursor', () => {
    const a = { preset: 'typewriter-cursor' as const, progress: 0.5, entering: true }
    const shown = Array.from({ length: 10 }, (_, i) => glyphLook(a, i, 10).visible)
    const n = shown.filter(Boolean).length
    expect(n).toBeGreaterThan(2)
    expect(n).toBeLessThan(8)
    expect(shown.slice(0, n).every(Boolean)).toBe(true)
    expect(cursorState(a, 10, 0)).toEqual({ after: n, visible: true })
  })

  it('scramble characters are deterministic', () => {
    expect(scrambleChar(3, 7)).toBe(scrambleChar(3, 7))
    const a = { preset: 'scramble' as const, progress: 0.5, entering: true }
    expect(glyphLook(a, 2, 10).char).toBe(glyphLook(a, 2, 10).char)
  })

  it('the resolver exposes the running char animation and no layer motion', () => {
    const { p, clip } = textProject()
    clip.visual.animationIn = { preset: 'chars-rise', duration: S(1) }
    clip.visual.animationOut = { preset: 'words-slide', duration: S(1) }
    const at = (t: number) => resolveFrame(p, t).layers.find((l) => l.clipId === clip.id)!
    expect(at(S(0.5)).textCharAnim).toEqual({ preset: 'chars-rise', progress: 0.5, entering: true })
    expect(at(S(0.5)).opacity).toBe(1)
    expect(at(S(0.5)).box.cy).toBe(at(S(2)).box.cy)
    expect(at(S(2)).textCharAnim).toBeUndefined()
    expect(at(S(3.5)).textCharAnim).toMatchObject({ preset: 'words-slide', entering: false })
  })
})

describe('keyframed text properties (TX-027)', () => {
  it('animates letter spacing and font size in the resolved layer', () => {
    const { p, clip } = textProject()
    addKeyframes(p, clip.id, ['text.letterSpacing'], 0, { values: { 'text.letterSpacing': 0 } })
    addKeyframes(p, clip.id, ['text.letterSpacing'], S(2), { values: { 'text.letterSpacing': 0.5 } })
    addKeyframes(p, clip.id, ['text.fontSize'], 0)
    addKeyframes(p, clip.id, ['text.fontSize'], S(2), { values: { 'text.fontSize': 0.2 } })
    const layer = (t: number) => resolveFrame(p, t).layers.find((l) => l.clipId === clip.id)!
    expect(layer(S(1)).text!.letterSpacing).toBeCloseTo(0.25)
    expect(layer(S(3)).text!.letterSpacing).toBeCloseTo(0.5)
    expect(layer(S(3)).sourceWidth).toBeGreaterThan(layer(0).sourceWidth)
    expect(clip.text.letterSpacing).toBe(0) // the static value is untouched
  })

  it('interpolates colours per channel', () => {
    const { p, clip } = textProject()
    clip.text.color = '#ff0000'
    addKeyframes(p, clip.id, ['text.color'], 0)
    addKeyframes(p, clip.id, ['text.color'], S(2), { values: { 'text.color': 0x0000ff } })
    expect(evaluateProperty(clip, 'text.color', S(1))).toBe((128 << 16) | 128)
    expect(textPropsAt(clip, S(1)).color).toBe('#800080')
    expect(textPropsAt(clip, S(2)).color).toBe('#0000ff')
  })

  it('returns the same object when nothing is keyframed', () => {
    const { clip } = textProject()
    expect(textPropsAt(clip, 0)).toBe(clip.text)
  })
})

describe('persistence of the new text fields', () => {
  it('survives a JSON round trip and validates', async () => {
    const { validateProject } = await import('@core/index')
    const { p, clip } = textProject('Game set match')
    clip.text.gradient = { colors: ['#ff0000', '#0000ff'], angle: 45 }
    clip.text.extraStrokes = [{ color: '#00ff00', width: 0.05 }]
    clip.text.glow = { color: '#ff00ff', radius: 0.3, strength: 0.8 }
    clip.text.bubble = { kind: 'speech', fill: '#ffffff', stroke: '#000000', strokeWidth: 0.05, padding: 0.4, tail: -0.3 }
    clip.text.words = [{ text: 'Game', start: 0, end: 10, emphasis: true }, { text: 'set', start: 10, end: 20 }, { text: 'match', start: 20, end: 30 }]
    clip.visual.animationIn = { preset: 'scramble', duration: S(1) }
    addKeyframes(p, clip.id, ['text.color'], 0)
    const back = JSON.parse(JSON.stringify(p))
    expect(validateProject(back)).toEqual([])
    expect(back.clips[clip.id].text).toEqual(clip.text)
    expect(back.clips[clip.id].keyframes['text.color'][0].value).toBe(0xffffff)
  })
})
