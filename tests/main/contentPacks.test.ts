/**
 * Bundled content packs (Dec 2026): caption fonts, Noto emoji stickers, the
 * original tennis sticker pack, tennis colour looks and the tennis title /
 * caption-style templates. Checks the files ship, licences cover them, and the
 * presets only reference fonts the app bundles.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EMOJI, EMOJI_CATEGORIES, STICKERS, STICKER_CATEGORIES, emojiDef, isBuiltinSticker } from '../../src/core/library/stickers'
import { FILTER_PRESETS, FILTER_CATEGORIES } from '../../src/core/effects/filters'
import { BUILT_IN_TEMPLATES, TENNIS_TEMPLATES } from '../../src/core/text/templates'

const ASSETS = resolve(__dirname, '../../src/renderer/src/assets')
const fonts = JSON.parse(readFileSync(join(ASSETS, 'fonts', 'manifest.json'), 'utf8')) as {
  family: string
  license: string
  faces: { file: string; weight: number; style: string; range: string }[]
}[]

describe('bundled caption fonts', () => {
  it('ships 22 Google Fonts families as WOFF2 under OFL or Apache, about 3 MB', () => {
    expect(fonts).toHaveLength(22)
    let bytes = 0
    for (const f of fonts) {
      expect(['OFL-1.1', 'Apache-2.0'], f.family).toContain(f.license)
      expect(f.faces.length, f.family).toBeGreaterThan(0)
      for (const face of f.faces) {
        const p = join(ASSETS, 'fonts', face.file)
        expect(existsSync(p), face.file).toBe(true)
        expect(readFileSync(p).subarray(0, 4).toString('latin1'), face.file).toBe('wOF2')
        expect(face.range, face.file).toMatch(/^U\+/)
        bytes += statSync(p).size
      }
    }
    expect(bytes).toBeLessThan(4 * 1024 * 1024)
    const files = readdirSync(join(ASSETS, 'fonts')).filter((f) => f.endsWith('.woff2'))
    expect(files).toHaveLength(fonts.reduce((n, f) => n + f.faces.length, 0))
  })

  it('LICENSES.txt carries the licence of every family', () => {
    const lic = readFileSync(join(ASSETS, 'fonts', 'LICENSES.txt'), 'utf8')
    for (const f of fonts) expect(lic.includes(`==== ${f.family} (${f.license})`), f.family).toBe(true)
    expect(lic).toContain('SIL OPEN FONT LICENSE Version 1.1')
    expect(lic).toContain('Apache License')
  })

  it('has bold weights for the caption fonts', () => {
    const fam = (n: string) => fonts.find((f) => f.family === n)!
    for (const n of ['Montserrat', 'Poppins', 'Kanit', 'Inter']) expect(fam(n).faces.some((x) => x.weight === 900), n).toBe(true)
    expect(fam('Barlow Condensed').faces.some((x) => x.style === 'italic' && x.weight === 800)).toBe(true)
  })
})

describe('sticker packs', () => {
  it('tennis is the first sticker category, with original drawn artwork', () => {
    expect(STICKER_CATEGORIES[0]).toEqual({ id: 'tennis', label: 'Tennis' })
    const tennis = STICKERS.filter((s) => s.category === 'tennis')
    expect(tennis.length).toBeGreaterThanOrEqual(20)
    for (const id of ['tennis-ball', 'tennis-racket', 'tennis-scoreboard', 'tennis-ace', 'tennis-match-point', 'tennis-out', 'tennis-court', 'tennis-shot-arrow'])
      expect(tennis.some((s) => s.id === id), id).toBe(true)
  })

  it('ships 320 Noto emoji as self-contained SVG files', () => {
    expect(EMOJI).toHaveLength(320)
    expect(new Set(EMOJI.map((e) => e.id)).size).toBe(EMOJI.length)
    const cats = new Set(EMOJI_CATEGORIES.map((c) => c.id))
    for (const e of EMOJI) {
      expect(cats.has(e.cat), e.id).toBe(true)
      const svg = readFileSync(join(ASSETS, 'emoji', `${e.id}.svg`), 'utf8')
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), e.id).toBe(true)
      expect(svg.trimEnd().endsWith('</svg>'), e.id).toBe(true)
      expect(svg, e.id).not.toMatch(/<script|https?:\/\/(?!www\.w3\.org)/i)
      expect([...e.char].map((c) => c.codePointAt(0)!.toString(16)).join('-'), e.id).toBe(e.id)
    }
    expect(readFileSync(join(ASSETS, 'emoji', 'LICENSE.txt'), 'utf8')).toMatch(/Noto Color Emoji[\s\S]*Apache License/)
    // Tennis, trophy, medals, fire, 100 for tennis edits.
    for (const id of ['1f3be', '1f3c6', '1f947', '1f525', '1f4af']) expect(emojiDef(`emoji-${id}`), id).toBeTruthy()
  })

  it('built-in sticker ids cover drawn stickers and emoji only', () => {
    expect(isBuiltinSticker('tennis-ace')).toBe(true)
    expect(isBuiltinSticker('emoji-1f3be')).toBe(true)
    expect(isBuiltinSticker('emoji-zzz')).toBe(false)
    expect(isBuiltinSticker('emoji-../../x')).toBe(false)
    expect(isBuiltinSticker('1f3be')).toBe(false)
  })
})

describe('tennis presets', () => {
  it('adds 10 Tennis & sport colour looks as the first filter category', () => {
    expect(FILTER_CATEGORIES[0]).toEqual({ id: 'sport', label: 'Tennis & sport' })
    expect(FILTER_PRESETS.filter((f) => f.category === 'sport').map((f) => f.id)).toEqual([
      'hard-court',
      'clay-court',
      'grass-court',
      'night-session',
      'broadcast',
      'indoor-fix',
      'overcast-fix',
      'highlight-reel',
      'ball-pop',
      'golden-match'
    ])
  })

  it('tennis titles and caption styles are built-ins and only use bundled fonts', () => {
    const families = new Set(fonts.map((f) => f.family))
    expect(TENNIS_TEMPLATES).toHaveLength(13)
    for (const t of TENNIS_TEMPLATES) {
      expect(BUILT_IN_TEMPLATES).toContain(t)
      expect(t.builtIn).toBe(true)
      for (const it of t.items) if (it.clip.type === 'text') expect(families.has(it.clip.text.fontFamily), `${t.name}: ${it.clip.text.fontFamily}`).toBe(true)
    }
    const captions = TENNIS_TEMPLATES.filter((t) => t.category === 'subtitle')
    expect(captions).toHaveLength(6)
    for (const c of captions) {
      const clip = c.items[0].clip
      expect(clip.type === 'text' && clip.text.wordStyle?.animation, c.name).toBeTruthy()
    }
  })
})
