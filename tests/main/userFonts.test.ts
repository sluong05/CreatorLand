import { describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importUserFont, listUserFonts, readUserFont } from '../../src/main/text/userFonts'
import { projectFontFamilies, replaceFontInProject } from '../../src/core/text/fontUsage'
import { addClip, addTrack, createProject, createTextClip } from '../../src/core'

/** A minimal sfnt with only a `name` table naming `family` (enough for the family reader). */
function fakeFont(family: string): Buffer {
  const str = Buffer.from(family, 'utf16le')
  for (let i = 0; i + 1 < str.length; i += 2) [str[i], str[i + 1]] = [str[i + 1], str[i]] // to UTF-16BE
  const name = Buffer.alloc(6 + 12 + str.length)
  name.writeUInt16BE(0, 0)
  name.writeUInt16BE(1, 2)
  name.writeUInt16BE(18, 4)
  name.writeUInt16BE(3, 6) // platform: Windows
  name.writeUInt16BE(1, 8)
  name.writeUInt16BE(0x409, 10)
  name.writeUInt16BE(1, 12) // family
  name.writeUInt16BE(str.length, 14)
  name.writeUInt16BE(0, 16)
  str.copy(name, 18)
  const head = Buffer.alloc(12 + 16)
  head.writeUInt32BE(0x00010000, 0)
  head.writeUInt16BE(1, 4)
  head.write('name', 12, 'latin1')
  head.writeUInt32BE(28, 20)
  head.writeUInt32BE(name.length, 24)
  return Buffer.concat([head, name])
}

describe('user fonts (TX-006)', () => {
  it('imports, lists and reads fonts; rejects non-fonts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cl-fonts-'))
    const src = mkdtempSync(join(tmpdir(), 'cl-fonts-src-'))
    writeFileSync(join(src, 'Brand.otf'), fakeFont('Brand Sans'))
    writeFileSync(join(src, 'bad.ttf'), Buffer.from('not a font'))
    writeFileSync(join(src, 'notes.txt'), 'x')
    expect(await importUserFont(dir, join(src, 'Brand.otf'))).toEqual([{ family: 'Brand Sans', file: 'Brand.otf' }])
    // Same file again: reused, not duplicated.
    await importUserFont(dir, join(src, 'Brand.otf'))
    expect(readdirSync(dir)).toEqual(['Brand.otf'])
    // A different font with the same file name gets a numbered name.
    const src2 = mkdtempSync(join(tmpdir(), 'cl-fonts-src2-'))
    writeFileSync(join(src2, 'Brand.otf'), fakeFont('Brand Serif'))
    expect(await importUserFont(dir, join(src2, 'Brand.otf'))).toEqual([{ family: 'Brand Serif', file: 'Brand 2.otf' }])
    await expect(importUserFont(dir, join(src, 'bad.ttf'))).rejects.toThrow(/not a valid font/)
    await expect(importUserFont(dir, join(src, 'notes.txt'))).rejects.toThrow(/not a .ttf or .otf/)
    expect(await listUserFonts(dir)).toEqual([
      { family: 'Brand Serif', file: 'Brand 2.otf' },
      { family: 'Brand Sans', file: 'Brand.otf' }
    ])
    expect((await readUserFont(dir, 'Brand.otf')).length).toBe(fakeFont('Brand Sans').length)
    await expect(readUserFont(dir, '../etc/passwd')).rejects.toThrow()
    await expect(readUserFont(dir, 'x.txt')).rejects.toThrow()
    expect(await listUserFonts(join(dir, 'missing'))).toEqual([])
  })

  it('finds and replaces the fonts a project uses (clip fonts and style runs)', () => {
    const p = createProject('f')
    const tr = addTrack(p, 'text')
    const a = createTextClip({ trackId: tr.id, start: 0 }, { content: 'hello', fontFamily: 'Gone Font' })
    a.text.runs = [{ start: 0, end: 2, fontFamily: 'Other Gone' }]
    addClip(p, a)
    addClip(p, createTextClip({ trackId: tr.id, start: 5_000_000 }, { content: 'x', fontFamily: 'Arial' }))
    expect(projectFontFamilies(p)).toEqual(['Gone Font', 'Other Gone', 'Arial'])
    expect(replaceFontInProject(p, 'Other Gone', 'Arial')).toBe(1)
    expect(projectFontFamilies(p)).toEqual(['Gone Font', 'Arial'])
  })
})
