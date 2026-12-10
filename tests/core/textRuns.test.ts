import { describe, expect, it } from 'vitest'
import { createTextClip, createTextProps, estimateTextSize, layoutText, applyCase, displayText } from '@core/index'
import { clearRunStyle, projectWordRuns, remapRuns, runSegments, runStyleOver, runsAfterWordRemoval, sanitizeRuns, setRunStyle, textRuns } from '@core/text/runs'
import { setTextContent, splitCaptionWords } from '@core/text/words'
import { applyTextStyle, TEXT_STYLE_PRESETS } from '@core/text/textLook'
import { extrudeSteps, paintTextureTile, shadeColor, textureTileSize, wordArtPresets, WORD_ART_IDS, type TileContext } from '@core/text/wordArt'
import type { TextClip, TextProps } from '@core/model/types'
import { S } from './fixtures'

const mono = (line: string) => [...line].length * 10

describe('style runs (TX-023)', () => {
  it('sets, merges and clears style on a range', () => {
    const t = { content: 'game set match', runs: undefined as TextProps['runs'] }
    t.runs = setRunStyle(t, 5, 8, { color: '#ffff00' })
    expect(t.runs).toEqual([{ start: 5, end: 8, color: '#ffff00' }])
    // Overlapping bold: splits into pieces with combined styles.
    t.runs = setRunStyle(t, 7, 14, { fontWeight: 900 })
    expect(t.runs).toEqual([
      { start: 5, end: 7, color: '#ffff00' },
      { start: 7, end: 8, color: '#ffff00', fontWeight: 900 },
      { start: 8, end: 14, fontWeight: 900 }
    ])
    expect(runStyleOver(t, 5, 8, 'color')).toBe('#ffff00')
    expect(runStyleOver(t, 4, 8, 'color')).toBeUndefined()
    // Clearing one key keeps the other.
    t.runs = setRunStyle(t, 0, 14, { fontWeight: undefined })
    expect(t.runs).toEqual([{ start: 5, end: 8, color: '#ffff00' }])
    expect(clearRunStyle(t, 0, 14)).toEqual([])
  })

  it('sanitizes malformed runs', () => {
    expect(sanitizeRuns([{ start: -3, end: 2, color: '#f00' }, { start: 5, end: 99, scale: 50 }, { start: 3, end: 3, color: '#0f0' }, { start: 1, end: 2 }], 8)).toEqual([
      { start: 0, end: 2, color: '#f00' },
      { start: 5, end: 8, scale: 4 }
    ])
    expect(sanitizeRuns([{ start: NaN, end: 4, color: '#f00' }], 8)).toEqual([])
  })

  it('runs follow edits: typing elsewhere, inside and at the edges', () => {
    const runs = [{ start: 5, end: 8, color: '#ff0' }] // "set"
    // Typing before the run shifts it.
    expect(remapRuns(runs, 'game set match', 'the game set match')).toEqual([{ start: 9, end: 12, color: '#ff0' }])
    // Typing after it leaves it.
    expect(remapRuns(runs, 'game set match', 'game set match point')).toEqual(runs)
    // Typing inside grows it.
    expect(remapRuns(runs, 'game set match', 'game seet match')).toEqual([{ start: 5, end: 9, color: '#ff0' }])
    // Typing right at its start does not join it; right at its end neither.
    expect(remapRuns(runs, 'game set match', 'game Xset match')).toEqual([{ start: 6, end: 9, color: '#ff0' }])
    expect(remapRuns(runs, 'game set match', 'game setX match')).toEqual([{ start: 5, end: 8, color: '#ff0' }])
    // Deleting part of it shrinks it; deleting all of it removes it.
    expect(remapRuns(runs, 'game set match', 'game st match')).toEqual([{ start: 5, end: 7, color: '#ff0' }])
    expect(remapRuns(runs, 'game set match', 'game  match')).toEqual([])
  })

  it('setTextContent keeps a yellow word yellow while typing elsewhere', () => {
    const c = createTextClip({ trackId: 'trk', start: 0 }, { content: 'I love pizza' }, S(3)) as TextClip
    c.text.runs = setRunStyle(c.text, 2, 6, { color: '#FFD43B' })
    setTextContent(c, 'I really love pizza')
    expect(c.text.content.slice(c.text.runs![0].start, c.text.runs![0].end)).toBe('love')
    setTextContent(c, '')
    expect(c.text.runs).toBeUndefined()
  })

  it('caption split and transcript word removal carry runs word by word', () => {
    const c = createTextClip({ trackId: 'trk', start: 0 }, { content: 'one two three four' }, S(4)) as TextClip
    c.text.words = [
      { text: 'one', start: 0, end: S(1) },
      { text: 'two', start: S(1), end: S(2) },
      { text: 'three', start: S(2), end: S(3) },
      { text: 'four', start: S(3), end: S(4) }
    ]
    c.text.runs = setRunStyle(c.text, 8, 13, { color: '#f00' }) // three
    const right = structuredClone(c)
    splitCaptionWords(c, right, S(2))
    expect(c.text.runs).toBeUndefined()
    expect(right.text.content).toBe('three four')
    expect(right.text.runs).toEqual([{ start: 0, end: 5, color: '#f00' }])
    expect(runsAfterWordRemoval('one two three four', [{ start: 8, end: 13, color: '#f00' }], new Set([1]), 'one three four')).toEqual([{ start: 4, end: 9, color: '#f00' }])
    expect(projectWordRuns('ab cd', [{ start: 3, end: 5, scale: 2 }], 0, 2, 'x y ab cd', 2)).toEqual([{ start: 7, end: 9, scale: 2 }])
  })

  it('segments split at run boundaries', () => {
    expect(runSegments([{ start: 2, end: 4, color: '#f00' }], 0, 6).map((s) => [s.start, s.end, !!s.style])).toEqual([
      [0, 2, false],
      [2, 4, true],
      [4, 6, false]
    ])
  })

  it('layout measures scaled runs and grows the line', () => {
    const t = createTextProps({ content: 'ab cd', fontSize: 0.1, lineHeight: 1 })
    const plain = layoutText(t, 1000, 1000, mono)
    expect(plain.width).toBe(50)
    t.runs = [{ start: 3, end: 5, scale: 2 }]
    const big = layoutText(t, 1000, 1000, mono)
    expect(big.width).toBe(70) // "ab " 30 + "cd" 20×2
    expect(big.height).toBe(200) // line height doubles
    expect(big.lines[0].start).toBe(0)
    // A styled measurer is used for run pieces.
    const styled = layoutText(t, 1000, 1000, mono, (text, st) => [...text].length * 10 * (st.scale ?? 1) + 1)
    expect(styled.width).toBe(71)
    // Resolver box estimate follows runs too.
    expect(estimateTextSize({ ...t, runs: undefined }, 1000).width).toBeLessThan(estimateTextSize(t, 1000).width)
  })

  it('wrapping keeps line offsets into the content', () => {
    const t = createTextProps({ content: 'aaa bbb ccc', fontSize: 0.1, lineHeight: 1.2, wrapWidth: 0.05 })
    const l = layoutText(t, 1000, 1000, mono)
    expect(l.lines.map((x) => [x.text, x.start])).toEqual([
      ['aaa', 0],
      ['bbb', 4],
      ['ccc', 8]
    ])
    expect(l.lines.map((x) => x.y)).toEqual([60, 180, 300])
  })

  it('curved text glyphs carry their content index', () => {
    const t = createTextProps({ content: 'ab\ncd', fontSize: 0.1, curve: 0.5 })
    const l = layoutText(t, 1000, 1000, mono)
    expect(l.glyphs!.map((g) => g.index)).toEqual([0, 1, 3, 4])
  })

  it('old projects without runs load unchanged', () => {
    const t = createTextProps({ content: 'x' })
    expect(textRuns(t)).toEqual([])
  })
})

describe('case options (TX-008)', () => {
  it('upper, lower and title case', () => {
    expect(applyCase('game set match', 'title')).toBe('Game Set Match')
    expect(applyCase("don't stop iPhone", 'title')).toBe("Don't Stop IPhone")
    expect(applyCase('Mixed Case', 'lower')).toBe('mixed case')
    expect(applyCase('straße', 'upper')).toBe('STRASSE')
    expect(applyCase('straße', 'upper', true)).toBe('STRAßE')
  })

  it('textCase wins over the legacy flag and drives the layout', () => {
    const t = createTextProps({ content: 'game set match', uppercase: true })
    expect(displayText(t)).toBe('GAME SET MATCH')
    t.textCase = 'title'
    expect(displayText(t)).toBe('Game Set Match')
    expect(layoutText(t, 1000, 1000, mono).lines[0].text).toBe('Game Set Match')
  })

  it('a preset with the caps flag resets the case mode', () => {
    const t = createTextProps({ content: 'x', textCase: 'title' })
    applyTextStyle(t, { uppercase: true })
    expect(t.textCase).toBeUndefined()
    applyTextStyle(t, { textCase: 'lower' })
    expect(t.textCase).toBe('lower')
    applyTextStyle(t, { textCase: 'bogus' as never })
    expect(t.textCase).toBe('lower')
  })
})

describe('vertical text (TX-009)', () => {
  it('one character per row, lines become columns, box matches glyphs', () => {
    const t = createTextProps({ content: 'abc\nde', fontSize: 0.1, lineHeight: 1.2, letterSpacing: 0, direction: 'vertical' })
    const l = layoutText(t, 1000, 1000, mono)
    expect(l.vertical).toBe(true)
    expect(l.glyphs!.length).toBe(5)
    const col0 = l.glyphs!.filter((g) => g.line === 0)
    // Same x within a column, rows 100px apart.
    expect(new Set(col0.map((g) => g.x)).size).toBe(1)
    expect(col0[1].y - col0[0].y).toBeCloseTo(100)
    expect(l.height).toBe(300)
    expect(l.width).toBe(240) // two columns of one line height (120)
    // Every glyph's cell lies inside the box.
    for (const g of l.glyphs!) {
      expect(Math.abs(g.x) + 60).toBeLessThanOrEqual(l.width / 2 + 1e-6)
      expect(Math.abs(g.y) + 50).toBeLessThanOrEqual(l.height / 2 + 1e-6)
    }
    // Columns run left to right; second column centred vertically with align=center.
    const col1 = l.glyphs!.filter((g) => g.line === 1)
    expect(col1[0].x).toBeGreaterThan(col0[0].x)
    expect((col1[0].y + col1[1].y) / 2).toBeCloseTo(0)
    expect(estimateTextSize(t, 1000).height).toBe(300)
  })
})

describe('word art (TX-020)', () => {
  it('ships original word-art presets that apply cleanly', () => {
    expect(wordArtPresets().length).toBe(WORD_ART_IDS.length)
    expect(WORD_ART_IDS.length).toBeGreaterThanOrEqual(10)
    for (const p of wordArtPresets()) {
      const t = createTextProps({ content: 'x' })
      applyTextStyle(t, p.style)
      expect(!!t.extrude || !!t.texture).toBe(true)
    }
    // Applying a plain preset clears the word art.
    const t = createTextProps({ content: 'x' })
    applyTextStyle(t, wordArtPresets()[0].style)
    applyTextStyle(t, TEXT_STYLE_PRESETS[0].style)
    expect(t.extrude).toBeNull()
    expect(t.texture).toBeNull()
  })

  it('extrusion steps go far to near along the angle', () => {
    const steps = extrudeSteps({ color: '#000000', depth: 0.2, angle: 0 }, 100)
    expect(steps.length).toBeGreaterThan(1)
    expect(steps[0].dx).toBeCloseTo(20)
    expect(steps[steps.length - 1].dx).toBeGreaterThan(0)
    expect(steps.every((s) => Math.abs(s.dy) < 1e-9)).toBe(true)
    expect(steps[0].shade).toBeGreaterThan(steps[steps.length - 1].shade)
    expect(extrudeSteps({ color: '#000', depth: 0, angle: 0 }, 100)).toEqual([])
    expect(extrudeSteps({ color: '#000', depth: 5, angle: 0 }, 1000).length).toBeLessThanOrEqual(48)
    expect(shadeColor('#ffffff', 0.5)).toBe('#808080')
  })

  it('texture tiles are deterministic', () => {
    const tex = { kind: 'noise' as const, colorA: '#000000', colorB: '#ffffff', scale: 0.3 }
    expect(textureTileSize(tex, 100)).toBe(30)
    const rec = () => {
      const ops: string[] = []
      const c: TileContext = {
        fillStyle: '',
        fillRect: (x, y, w, h) => ops.push(`${x},${y},${w},${h}`),
        beginPath: () => {},
        arc: () => {},
        fill: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} })
      }
      paintTextureTile(c, tex, 30)
      return ops
    }
    expect(rec()).toEqual(rec())
    expect(rec().length).toBeGreaterThan(5)
  })
})
